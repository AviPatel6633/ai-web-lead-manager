// What this browser remembers about its chats (2.7): the open chat's id, and a
// short list of its own chats for the "Your chats" list. Only ids and titles:
// the messages live in the database (D4) and are fetched when a chat is opened.
//
// localStorage can be missing or full (private windows, strict settings), so
// every read and write is wrapped: the page still works, it just forgets.

export interface SavedChat {
  id: string;
  title: string; // the chat's first message, shortened
  updatedAt: string; // ISO time of the last message sent from this browser
}

const CURRENT_KEY = "leadManager.currentChat";
const LIST_KEY = "leadManager.chats";
const MAX_CHATS = 20;
const MAX_TITLE = 60;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: nothing to do.
  }
}

export function loadCurrentChat(): string | null {
  return read(CURRENT_KEY);
}

export function saveCurrentChat(id: string | null): void {
  write(CURRENT_KEY, id);
}

function isSavedChat(x: unknown): x is SavedChat {
  const c = x as SavedChat;
  return typeof c === "object" && c !== null && typeof c.id === "string" &&
    typeof c.title === "string" && typeof c.updatedAt === "string";
}

// Newest first. Anything unreadable in storage is ignored, not trusted.
export function loadChats(): SavedChat[] {
  try {
    const parsed: unknown = JSON.parse(read(LIST_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isSavedChat) : [];
  } catch {
    return [];
  }
}

function saveChats(chats: SavedChat[]): SavedChat[] {
  write(LIST_KEY, JSON.stringify(chats));
  return chats;
}

export function shortTitle(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > MAX_TITLE ? `${oneLine.slice(0, MAX_TITLE - 1)}…` : oneLine;
}

// Moves a chat to the top of the list (adding it if new) and returns the list.
// A chat keeps the title it was first saved with.
export function rememberChat(id: string, firstMessage: string): SavedChat[] {
  const chats = loadChats();
  const old = chats.find((c) => c.id === id);
  const entry: SavedChat = {
    id,
    title: old?.title ?? shortTitle(firstMessage),
    updatedAt: new Date().toISOString(),
  };
  return saveChats([entry, ...chats.filter((c) => c.id !== id)].slice(0, MAX_CHATS));
}

export function forgetChat(id: string): SavedChat[] {
  return saveChats(loadChats().filter((c) => c.id !== id));
}
