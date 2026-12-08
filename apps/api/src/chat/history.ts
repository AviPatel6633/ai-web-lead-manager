// Turning saved messages into the history the AI service gets (D4, D6, G4).

// A message as stored in PostgreSQL. pg returns bigint ids as strings, so ids
// stay strings here and are never added up.
export interface SavedMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tokens: number;
}

// One turn sent to the AI service. `lastId` is the id of the last saved message
// in this turn, so a summary that covers it can be saved as summary_through (2.6).
export interface HistoryTurn {
  role: "user" | "assistant";
  content: string;
  tokens: number;
  lastId: string;
}

// G4: a visitor message's size is estimated as characters / 4, rounded up.
// Replies get their exact size from the API's output_tokens instead.
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// Builds the turns for the AI service from saved messages, oldest first.
// - Two messages in a row from the same side are joined into one turn. That
//   happens after a failed call (D6): the visitor's first message was saved and
//   never answered, then they typed something else.
// - The history must start with the visitor (services/ai checks it), so a reply
//   at the very start (only possible right after a summary point) is skipped.
export function toHistory(saved: SavedMessage[]): HistoryTurn[] {
  const turns: HistoryTurn[] = [];
  for (const m of saved) {
    const prev = turns.at(-1);
    if (prev && prev.role === m.role) {
      prev.content += `\n\n${m.content}`;
      prev.tokens += m.tokens;
      prev.lastId = m.id;
      continue;
    }
    if (turns.length === 0 && m.role === "assistant") continue;
    turns.push({ role: m.role, content: m.content, tokens: m.tokens, lastId: m.id });
  }
  return turns;
}
