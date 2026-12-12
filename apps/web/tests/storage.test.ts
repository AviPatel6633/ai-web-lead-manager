import { afterEach, describe, expect, it, vi } from "vitest";
import {
  forgetChat,
  loadChats,
  loadCurrentChat,
  rememberChat,
  saveCurrentChat,
  shortTitle,
} from "../src/storage";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("storage (2.7)", () => {
  it("keeps the open chat's id, and clears it with null", () => {
    saveCurrentChat("abc");
    expect(loadCurrentChat()).toBe("abc");
    saveCurrentChat(null);
    expect(loadCurrentChat()).toBeNull();
  });

  it("makes a one-line title of at most 60 characters", () => {
    expect(shortTitle("  Need a quote\n\nfor 3   sites ")).toBe("Need a quote for 3 sites");
    const title = shortTitle("x".repeat(100));
    expect(title).toHaveLength(60);
    expect(title.endsWith("…")).toBe(true);
  });

  it("puts the latest chat first and keeps a chat's first title", () => {
    rememberChat("a", "First chat");
    rememberChat("b", "Second chat");
    rememberChat("a", "A later message");
    expect(loadChats().map((c) => [c.id, c.title])).toEqual([
      ["a", "First chat"],
      ["b", "Second chat"],
    ]);
  });

  it("keeps at most 20 chats", () => {
    for (let i = 0; i < 25; i++) rememberChat(`chat-${i}`, `Message ${i}`);
    const chats = loadChats();
    expect(chats).toHaveLength(20);
    expect(chats[0].id).toBe("chat-24");
  });

  it("forgets a chat", () => {
    rememberChat("a", "One");
    rememberChat("b", "Two");
    expect(forgetChat("a").map((c) => c.id)).toEqual(["b"]);
    expect(loadChats().map((c) => c.id)).toEqual(["b"]);
  });

  it("ignores broken or wrong-shaped data in storage", () => {
    localStorage.setItem("leadManager.chats", "{not json");
    expect(loadChats()).toEqual([]);
    localStorage.setItem(
      "leadManager.chats",
      JSON.stringify([{ id: "a", title: "ok", updatedAt: "2026-12-08T10:00:00.000Z" }, { id: 7 }, null]),
    );
    expect(loadChats().map((c) => c.id)).toEqual(["a"]);
  });

  it("still works when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(loadCurrentChat()).toBeNull();
    expect(() => saveCurrentChat("abc")).not.toThrow();
    expect(rememberChat("a", "Hello").map((c) => c.id)).toEqual(["a"]);
  });
});
