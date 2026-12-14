import type { ReactNode } from "react";
import type { Citation } from "@/lib/teaching";

/**
 * Some models write private-use citation tokens instead of annotations, for
 * example U+E200 "cite" U+E202 "turn0search1" U+E201. They are never meant
 * for readers; a token still streaming in at the end is hidden too.
 */
const OPEN = String.fromCharCode(0xe200),
  CLOSE = String.fromCharCode(0xe201),
  TOKEN = new RegExp(OPEN + "[^" + CLOSE + "]*(" + CLOSE + "|$)", "g"),
  PRIVATE = new RegExp(
    "[" + OPEN + "-" + String.fromCharCode(0xe2ff) + "]",
    "g",
  );
export function stripCitationTokens(text: string) {
  return text
    .replace(TOKEN, "")
    .replace(PRIVATE, "")
    .replace(/ +([.,;:])/g, "$1");
}
/** Marks where a citation sat in the text; never appears in model output. */
const MARK = "\u0000";

/**
 * Renders the assistant's reply: short paragraphs, bullet and numbered lists,
 * headings, **bold**, *italic* and links, with web citations as numbered
 * links. No HTML from the reply is ever interpreted.
 */
export default function CitedText({
  text,
  citations = [],
}: {
  text: string;
  citations?: Citation[];
}) {
  // Citation offsets refer to the raw reply, so swap them for markers first.
  const sorted = [...citations].sort((a, b) => a.start - b.start);
  const links: Citation[] = [];
  let raw = "",
    offset = 0;
  for (const c of sorted) {
    if (c.start < offset || c.end < c.start || c.end > text.length) continue;
    raw += text.slice(offset, c.start) + MARK + links.length + MARK;
    links.push(c);
    offset = c.end;
  }
  raw += text.slice(offset);
  raw = stripCitationTokens(raw);
  const numbers = new Map<string, number>();
  const cite = (i: number, key: string) => {
    const c = links[i];
    if (!c) return null;
    if (!numbers.has(c.url)) numbers.set(c.url, numbers.size + 1);
    return (
      <a
        className="inline-citation"
        key={key}
        href={c.url}
        title={c.title}
        target="_blank"
        rel="noreferrer"
      >
        [{numbers.get(c.url)}]
      </a>
    );
  };
  const inline = (line: string, key: string): ReactNode[] => {
    const out: ReactNode[] = [];
    const pattern = new RegExp(
      MARK +
        "(\\d+)" +
        MARK +
        "|\\*\\*(.+?)\\*\\*|(?<![\\w*])\\*(?!\\s)(.+?)(?<!\\s)\\*(?![\\w*])|`([^`]+)`|\\[([^\\]]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)",
      "g",
    );
    let last = 0,
      m: RegExpExecArray | null,
      n = 0;
    while ((m = pattern.exec(line))) {
      if (m.index > last) out.push(line.slice(last, m.index));
      const k = key + "-" + n++;
      if (m[1] !== undefined) out.push(cite(Number(m[1]), k));
      else if (m[2] !== undefined)
        out.push(<strong key={k}>{inline(m[2], k)}</strong>);
      else if (m[3] !== undefined) out.push(<em key={k}>{inline(m[3], k)}</em>);
      else if (m[4] !== undefined) out.push(<code key={k}>{m[4]}</code>);
      else
        out.push(
          <a key={k} href={m[6]} target="_blank" rel="noreferrer">
            {m[5]}
          </a>,
        );
      last = pattern.lastIndex;
    }
    if (last < line.length) out.push(line.slice(last));
    return out;
  };
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: ReactNode[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    blocks.push(<Tag key={"list-" + blocks.length}>{list.items}</Tag>);
    list = null;
  };
  raw.split("\n").forEach((line, i) => {
    const key = "line-" + i;
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line),
      numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line),
      heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      const ordered = !!numbered;
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push(
        <li key={key}>{inline((bullet ?? numbered)![1], key)}</li>,
      );
      return;
    }
    flush();
    if (!line.trim()) return;
    if (heading) blocks.push(<h4 key={key}>{inline(heading[1], key)}</h4>);
    else blocks.push(<p key={key}>{inline(line, key)}</p>);
  });
  flush();
  return <>{blocks}</>;
}
