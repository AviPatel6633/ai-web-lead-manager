// A search box's text as an ILIKE pattern: % and _ match themselves, not
// "anything", and backslash (ILIKE's escape character) is escaped too.
export function likePattern(text: string, max = 100): string {
  const escaped = text.trim().slice(0, max).replace(/[%_\\]/g, (c) => `\\${c}`);
  return `%${escaped}%`;
}
