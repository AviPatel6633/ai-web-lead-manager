import { useEffect, useState, type FormEvent } from "react";
import { ChatError, MESSAGES, sendChat, type ChatMessage } from "./api";

const MAX_CHARS = 4000; // matches the AI service limit per message
// After this long, tell the visitor we're still working (retries can take ~60 s).
export const SLOW_AFTER_MS = 10_000;

export function App() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [loading]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || loading) return;

    const history: ChatMessage[] = [...messages, { role: "user", content: text }];
    setMessages(history);
    setInput("");
    setError(null);
    setLoading(true);
    try {
      const reply = await sendChat(history);
      setMessages([...history, { role: "assistant", content: reply }]);
    } catch (err) {
      // Drop the unanswered user turn so the next request still alternates
      // user/assistant, and put the text back so it can be resent.
      setMessages(messages);
      setInput(text);
      console.error("Chat request failed:", err instanceof ChatError ? err.detail : err);
      setError(err instanceof ChatError ? err.message : MESSAGES.unknown);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="chat">
      <h1>AI Web Lead Manager</h1>
      <ul className="messages" aria-label="Conversation">
        {messages.map((m, i) => (
          <li key={i} className={`message ${m.role}`}>
            {m.content}
          </li>
        ))}
        {loading && (
          <li className="message assistant pending">
            {slow ? "Still thinking… this is taking longer than usual." : "Thinking…"}
          </li>
        )}
      </ul>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <form onSubmit={handleSubmit}>
        <textarea
          aria-label="Message"
          value={input}
          maxLength={MAX_CHARS}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder="Type a message…"
          rows={2}
          disabled={loading}
        />
        <button type="submit" disabled={loading || !input.trim()}>
          Send
        </button>
      </form>
    </main>
  );
}
