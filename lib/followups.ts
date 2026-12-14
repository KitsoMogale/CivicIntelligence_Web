/**
 * The AI ends a reply with a "Next questions:" list. Show the reply without it
 * and offer the questions as buttons. Replies without the list are unchanged.
 */
const HEADING =
  /^\s*(?:#+\s*|\*\*)?(?:next questions|questions to explore next|you could ask next)\s*:?\s*(?:\*\*)?\s*:?\s*$/i;
const ITEM = /^\s*(?:[-*•]|\d+[.)])\s+(.+?)\s*$/;

export function splitFollowups(text: string): {
  body: string;
  questions: string[];
} {
  const lines = text.split("\n");
  const at = lines.findLastIndex((line) => HEADING.test(line));
  if (at < 0) return { body: text, questions: [] };
  const questions = lines
    .slice(at + 1)
    .map((line) => ITEM.exec(line)?.[1] ?? "")
    .map((q) =>
      q
        .replace(/\*\*|__|`/g, "")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .trim(),
    )
    .filter(Boolean)
    .slice(0, 3)
    .map((q) => q.slice(0, 200));
  return {
    body: lines.slice(0, at).join("\n").trimEnd(),
    questions,
  };
}
