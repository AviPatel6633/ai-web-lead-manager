// Turns an assistant reply into DOM nodes with light formatting: paragraphs,
// bullet and numbered lists, **bold**, *italic*, and clickable links, emails
// and phone numbers. It never uses innerHTML: every piece of text goes in as a
// text node, so a reply can't inject markup into the host page.

const INLINE =
  /(\*\*[^*\n]+\*\*)|(\*[^*\s][^*\n]*\*)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|([\w.+-]+@[\w-]+(?:\.[\w-]+)+)|(\+?\d[\d ()-]{7,}\d)/g;

function inline(text: string): Node[] {
  const out: Node[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(document.createTextNode(text.slice(last, at)));
    const [all, bold, italic, url, email, phone] = m;
    if (bold || italic) {
      const node = document.createElement(bold ? "strong" : "em");
      node.append(...inline(all.slice(bold ? 2 : 1, bold ? -2 : -1)));
      out.push(node);
    } else {
      const a = document.createElement("a");
      a.textContent = all;
      if (url) {
        a.href = url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      } else if (email) a.href = `mailto:${email}`;
      else if (phone) a.href = `tel:${phone.replace(/[^\d+]/g, "")}`;
      out.push(a);
    }
    last = at + all.length;
  }
  if (last < text.length) out.push(document.createTextNode(text.slice(last)));
  return out;
}

const BULLET = /^\s*[-*\u2022]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;

export function renderRich(text: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  for (const block of text.trim().split(/\n\s*\n/)) {
    // A block can mix text and a list ("Options:\n- a\n- b"): group runs of lines.
    let current: HTMLElement | null = null;
    let currentKind = "";
    for (const line of block.split("\n")) {
      if (!line.trim()) continue;
      const kind = BULLET.test(line) ? "ul" : NUMBER.test(line) ? "ol" : "p";
      if (kind !== currentKind || !current) {
        current = document.createElement(kind);
        currentKind = kind;
        frag.append(current);
      } else if (kind === "p") current.append(document.createElement("br"));
      if (kind === "p") current.append(...inline(line));
      else {
        const li = document.createElement("li");
        li.append(...inline(line.replace(kind === "ul" ? BULLET : NUMBER, "")));
        current.append(li);
      }
    }
  }
  return frag;
}
