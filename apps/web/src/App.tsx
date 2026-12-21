import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChatError, MESSAGES, StoppedError, loadConversation, streamChat, type ChatMessage } from "./api";
import {
  forgetChat,
  loadChats,
  loadCurrentChat,
  rememberChat,
  saveCurrentChat,
  type SavedChat,
} from "./storage";

const MAX_CHARS = 4000; // matches the API's limit per message
// After this long, tell the visitor we're still working (retries can take ~60 s).
export const SLOW_AFTER_MS = 10_000;

export function App() {
  // The chat the API keeps for us (D4): null means the next message starts a new one.
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [chats, setChats] = useState<SavedChat[]>(() => loadChats());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  // The reply as it streams in (3.5), and how to stop it.
  const [streaming, setStreaming] = useState<string | null>(null);
  const stopRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [loading]);

  // Not a hook: it just records which chat is open, here and in localStorage.
  function selectChat(id: string | null) {
    setConversationId(id);
    saveCurrentChat(id);
  }

  // Opens a saved chat: its messages come from the database (2.7).
  async function openChat(id: string) {
    selectChat(id);
    setMessages([]);
    setError(null);
    setOpening(true);
    try {
      const saved = await loadConversation(id);
      if (saved === null) {
        // Gone (the database was reset, say): forget it and start fresh.
        setChats(forgetChat(id));
        selectChat(null);
      } else {
        setMessages(saved);
      }
    } catch (err) {
      console.error("Loading the chat failed:", err instanceof ChatError ? err.detail : err);
      setError(err instanceof ChatError ? err.message : MESSAGES.unknown);
    } finally {
      setOpening(false);
    }
  }

  // On page load, reopen the chat this browser was in. The ref stops React's
  // development double-run (StrictMode) from fetching it twice.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    const id = loadCurrentChat();
    if (id) void openChat(id);
  }, []);

  function newChat() {
    selectChat(null);
    setMessages([]);
    setInput("");
    setError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || loading || opening) return;

    const history: ChatMessage[] = [...messages, { role: "user", content: text }];
    const firstMessage = messages.find((m) => m.role === "user")?.content ?? text;
    setMessages(history);
    setInput("");
    setError(null);
    setLoading(true);
    setStreaming("");
    const stop = new AbortController();
    stopRef.current = stop;
    try {
      const { conversationId: id, reply } = await streamChat(conversationId, text, {
        onDelta: (piece) => setStreaming((shown) => (shown ?? "") + piece),
        onReplace: (safe) => setStreaming(safe),
        signal: stop.signal,
      });
      selectChat(id);
      setChats(rememberChat(id, firstMessage));
      setMessages([...history, { role: "assistant", content: reply }]);
    } catch (err) {
      const keptIn = err instanceof StoppedError || err instanceof ChatError ? err.conversationId : null;
      const partial = err instanceof StoppedError || err instanceof ChatError ? err.partial : "";
      if (err instanceof StoppedError || partial) {
        // Stopped, or failed after some words: the API saved both turns, so they stay.
        if (keptIn) {
          selectChat(keptIn);
          setChats(rememberChat(keptIn, firstMessage));
        }
        setMessages(partial ? [...history, { role: "assistant", content: partial }] : history);
        if (err instanceof ChatError) {
          console.error("Chat request failed:", err.detail);
          setError(err.message);
        }
        return;
      }
      // Take the unanswered turn off the screen and put the text back. The API
      // has already saved it (D6): sending it again won't save it twice.
      setMessages(messages);
      setInput(text);
      if (err instanceof ChatError && err.status === 404 && conversationId) {
        // The chat is gone: clear it, so the next send starts a fresh one
        // instead of showing history the new chat won't have.
        setChats(forgetChat(conversationId));
        selectChat(null);
        setMessages([]);
      } else if (err instanceof ChatError && err.conversationId) {
        selectChat(err.conversationId);
        setChats(rememberChat(err.conversationId, firstMessage));
      }
      console.error("Chat request failed:", err instanceof ChatError ? err.detail : err);
      setError(err instanceof ChatError ? err.message : MESSAGES.unknown);
    } finally {
      stopRef.current = null;
      setStreaming(null);
      setLoading(false);
    }
  }

  const busy = loading || opening;

  return (
    <main className="chat">
      <header className="top">
        <h1>AI Web Lead Manager</h1>
        <button type="button" className="secondary" onClick={newChat} disabled={busy}>
          New chat
        </button>
      </header>
      {chats.length > 0 && (
        <nav aria-label="Your chats" className="chats">
          {chats.map((c) => (
            <button
              key={c.id}
              type="button"
              className="chip"
              aria-current={c.id === conversationId ? "true" : undefined}
              onClick={() => void openChat(c.id)}
              disabled={busy || c.id === conversationId}
              title={new Date(c.updatedAt).toLocaleString()}
            >
              {c.title}
            </button>
          ))}
        </nav>
      )}
      <ul className="messages" aria-label="Conversation">
        {opening && <li className="message assistant pending">Loading your chat…</li>}
        {messages.map((m, i) => (
          <li key={i} className={`message ${m.role}`}>
            {m.content}
          </li>
        ))}
        {loading && streaming && <li className="message assistant streaming">{streaming}</li>}
        {loading && !streaming && (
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
          disabled={busy}
        />
        {loading ? (
          <button type="button" className="secondary" onClick={() => stopRef.current?.abort()}>
            Stop
          </button>
        ) : (
          <button type="submit" disabled={busy || !input.trim()}>
            Send
          </button>
        )}
      </form>
    </main>
  );
}
