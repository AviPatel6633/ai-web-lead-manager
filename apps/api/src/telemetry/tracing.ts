// Tracing (8.4): OpenTelemetry spans for every chat turn, knowledge search,
// background job and call to services/ai. The trace id travels to services/ai
// in the W3C `traceparent` header, so one trace shows the whole turn: the API's
// steps, then each LLM call services/ai made, with its model, tokens and cost.
//
// Off unless OTEL_EXPORTER_OTLP_ENDPOINT is set (Jaeger, Grafana Tempo, or
// Langfuse's OTLP endpoint). Off, every span is a free no-op.
import { context, propagation, SpanStatusCode, trace, type Span } from "@opentelemetry/api";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, type SpanProcessor } from "@opentelemetry/sdk-trace-base";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import type { NextFunction, Request, Response } from "express";

const tracer = () => trace.getTracer("lead-manager-api");

// Called once at startup (server.ts, worker-main.ts). Tests pass their own
// processor (an in-memory exporter) instead of the OTLP one.
export function initTracing(serviceName: string, processor?: SpanProcessor): NodeTracerProvider | null {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!processor && !endpoint) return null;
  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({ "service.name": process.env.OTEL_SERVICE_NAME || serviceName }),
    spanProcessors: [processor ?? new BatchSpanProcessor(new OTLPTraceExporter())],
  });
  provider.register({ propagator: new W3CTraceContextPropagator() });
  console.log(processor ? "Tracing on (test exporter)" : `Tracing on: sending spans to ${endpoint}`);
  return provider;
}

// Runs `fn` inside a new span, ending it (and marking errors) when it settles.
export async function withSpan<T>(name: string, attributes: Record<string, string | number | boolean | undefined>, fn: (span: Span) => Promise<T>): Promise<T> {
  return tracer().startActiveSpan(name, { attributes: clean(attributes) }, async (span) => {
    try {
      return await fn(span);
    } catch (err) {
      span.recordException(err as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: String((err as Error)?.message ?? err) });
      throw err;
    } finally {
      span.end();
    }
  });
}

// Express middleware: one span per request, active for every await inside the
// handler, ended when the response is done (a stream ends when it closes).
export function tracedRoute(name: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const span = tracer().startSpan(name, { attributes: { "http.request.method": req.method, "url.path": req.path } });
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      span.setAttribute("http.response.status_code", res.statusCode);
      if (res.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
      span.end();
    };
    res.on("finish", end);
    res.on("close", end);
    res.locals.span = span;
    context.with(trace.setSpan(context.active(), span), next);
  };
}

// Adds attributes to the current span (conversation id, organization, model).
export function annotate(attributes: Record<string, string | number | boolean | undefined | null>): void {
  trace.getActiveSpan()?.setAttributes(clean(attributes));
}

// Headers that carry the current trace to services/ai.
export function traceHeaders(): Record<string, string> {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier;
}

// The current trace id, or null when tracing is off (saved on llm_calls).
export function currentTraceId(): string | null {
  const ctx = trace.getActiveSpan()?.spanContext();
  return ctx && ctx.traceId !== "00000000000000000000000000000000" && ctx.traceFlags & 1 ? ctx.traceId : null;
}

function clean(a: Record<string, unknown>): Record<string, string | number | boolean> {
  return Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined && v !== null)) as Record<string, string | number | boolean>;
}
