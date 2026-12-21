import { useRef, useState } from "react";
import { api, fileToBase64, shortDate } from "../api";
import type { PageProps } from "../DashboardApp";
import { useApi } from "../useApi";

interface Doc {
  id: string;
  title: string;
  filename: string;
  status: "pending" | "processing" | "ready" | "failed";
  error: string | null;
  chunk_count: number;
  created_at: string;
}

const STATUS: Record<Doc["status"], string> = {
  pending: "Waiting",
  processing: "Reading",
  ready: "Ready",
  failed: "Couldn't read",
};

export function Knowledge({ can, me }: PageProps) {
  const { data, error, reload } = useApi<{ documents: Doc[] }>("/api/app/documents");
  const [busy, setBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const off = me.org?.features.knowledge === false;

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setUploadError(null);
    try {
      for (const file of Array.from(files)) {
        await api("/api/app/documents", {
          method: "POST",
          body: { filename: file.name, content_base64: await fileToBase64(file) },
        });
      }
      await reload();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function remove(doc: Doc) {
    if (!confirm(`Remove ${doc.filename} from the knowledge base?`)) return;
    await api(`/api/app/documents/${doc.id}`, { method: "DELETE" });
    await reload();
  }

  return (
    <>
      <h1>Knowledge base</h1>
      <p className="muted">
        The assistant answers questions about prices, services and policies only from these files, and cites them.
      </p>
      {off && <p className="error">Knowledge base answers are switched off for your organization.</p>}
      {error && <p className="error">{error}</p>}
      {can("admin") && (
        <div className="card row-between">
          <span>PDF, HTML, Markdown or text, up to 10 MB each.</span>
          <input ref={input} type="file" multiple accept=".pdf,.html,.htm,.md,.markdown,.txt" hidden onChange={(e) => void upload(e.target.files)} />
          <button className="primary" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? "Uploading…" : "Upload files"}
          </button>
        </div>
      )}
      {uploadError && <p className="error">{uploadError}</p>}
      <table className="table">
        <thead>
          <tr><th>File</th><th>Status</th><th>Parts</th><th>Added</th><th /></tr>
        </thead>
        <tbody>
          {data?.documents.map((d) => (
            <tr key={d.id}>
              <td>{d.title || d.filename}</td>
              <td title={d.error ?? ""}>{STATUS[d.status]}</td>
              <td>{d.chunk_count}</td>
              <td>{shortDate(d.created_at)}</td>
              <td>{can("admin") && <button className="link" onClick={() => void remove(d)}>Remove</button>}</td>
            </tr>
          ))}
          {data?.documents.length === 0 && (
            <tr><td colSpan={5} className="muted">No files yet.</td></tr>
          )}
        </tbody>
      </table>
      {data?.documents.some((d) => d.status === "pending" || d.status === "processing") && (
        <button onClick={() => void reload()}>Refresh</button>
      )}
    </>
  );
}
