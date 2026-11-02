import { useState, type FormEvent } from "react";
import { sendChat, type ChatMessage } from "./api";

const MAX_CHARS = 4000; // matches the AI service limit per message

export function App() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      setError(err instanceof Error ? err.message : "Something went wrong");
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
        {loading && <li className="message assistant pending">Thinking…</li>}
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
