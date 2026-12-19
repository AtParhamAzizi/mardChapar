import type { Edit, SyntaxSpan } from "./autocomplete/protocol.ts";

export function editorPosition(text: string, offset: number) {
  const before = text.slice(0, offset);
  return { line: before.split("\n").length, column: before.length - before.lastIndexOf("\n") };
}

export function applyEditorChanges(text: string, changes: Edit[], start: number, end: number) {
  let result = "";
  let offset = 0;
  let selectionStart = start;
  let selectionEnd = end;
  const adjust = (position: number, selection: number, change: Edit) => {
    if (position < change.start) return selection;
    if (position < change.end) return selection + change.start - position + change.text.length;
    return selection + change.text.length - (change.end - change.start);
  };
  for (const change of [...changes].sort((first, second) => first.start - second.start)) {
    result += text.slice(offset, change.start) + change.text;
    offset = change.end;
    selectionStart = adjust(start, selectionStart, change);
    selectionEnd = adjust(end, selectionEnd, change);
  }
  return { text: result + text.slice(offset), start: selectionStart, end: selectionEnd };
}

export function findLiteral(text: string, query: string, position: number, backwards = false) {
  if (!query) return;
  const start = backwards
    ? (position >= query.length ? text.lastIndexOf(query, position - query.length) : -1)
    : text.indexOf(query, position);
  const match = start >= 0 ? start : backwards ? text.lastIndexOf(query) : text.indexOf(query);
  if (match >= 0) return { start: match, end: match + query.length };
}

export function indentNewline(text: string, start: number, end: number) {
  const line = text.lastIndexOf("\n", start - 1) + 1;
  const before = text.slice(line, start);
  const indent = /^[ \t]*/u.exec(before)?.[0] ?? "";
  const pair = { "{": "}", "[": "]", "(": ")" }[before.trimEnd().at(-1) ?? ""];
  if (!pair) return { text: "\n" + indent, caret: start + indent.length + 1 };
  const closing = text[end] === pair ? "\n" + indent : "";
  return { text: "\n" + indent + "  " + closing, caret: start + indent.length + 3 };
}

export function jsonIssue(text: string) {
  if (!text.trim() || text.length > 65536) return;
  const templateAware = text.replace(/"(?:\\.|[^"\\])*"|\{\{[^{}\r\n]+\}\}/gu, (token) => token.startsWith('"')
    ? token : "0" + " ".repeat(token.length - 1));
  try { JSON.parse(templateAware); }
  catch (error) {
    if (!(error instanceof SyntaxError)) return;
    const position = /(?:position|offset)\s+(\d+)/u.exec(error.message)?.[1];
    const line = position === undefined ? undefined : templateAware.slice(0, Number(position)).split("\n").length;
    return line === undefined ? "Invalid JSON structure." : `Invalid JSON near line ${line}.`;
  }
}

const open: Record<string, string | undefined> = { "{": "}", "[": "]", "(": ")" };
const closers = new Set(Object.values(open));
const ignoredSyntax = (kind: string) => kind === "comment" || kind.includes("string") || kind.includes("regular expression");

export function bracketPairs(text: string, syntax?: SyntaxSpan[]) {
  const pairs = new Map<number, number>();
  if (text.length > 65536) return pairs;
  const ignored = syntax?.filter(({ kind }) => ignoredSyntax(kind)) ??
    [...text.matchAll(/"(?:\\.|[^"\\])*"/gu)].map((match) => ({ start: match.index, length: match[0].length }));
  const stack: { index: number; char: string }[] = [];
  let range = 0;
  for (let index = 0; index < text.length; index++) {
    if (ignored[range]?.start === index) { index += ignored[range++].length - 1; continue; }
    const char = text[index];
    if (open[char]) stack.push({ index, char });
    else if (closers.has(char)) {
      const entry = stack.pop();
      if (!entry || open[entry.char] !== char) stack.length = 0;
      else {
        pairs.set(entry.index, index);
        pairs.set(index, entry.index);
      }
    }
  }
  return pairs;
}

export function scriptTokens(text: string, syntax: SyntaxSpan[]) {
  const parts: { kind?: string; value: string }[] = [];
  let offset = 0;
  for (const { start, length, kind } of syntax) {
    if (start < offset) continue;
    if (start > offset) parts.push({ value: text.slice(offset, start) });
    offset = start + length;
    const color = kind === "keyword" ? "keyword" : kind === "comment" ? "literal" :
      kind.includes("string") ? "string" : kind.includes("numeric") ? "number" : undefined;
    parts.push({ kind: color, value: text.slice(start, offset) });
  }
  if (offset < text.length) parts.push({ value: text.slice(offset) });
  return parts;
}

export function markBrackets(parts: { kind?: string; value: string }[], bracket: number, match: number) {
  const brackets = [Math.min(bracket, match), Math.max(bracket, match)];
  let offset = 0;
  return parts.flatMap(({ value, kind }) => {
    const end = offset + value.length;
    const start = offset;
    offset = end;
    if (!brackets.length || brackets[0] >= end) return [{ value, kind }];
    const result: typeof parts = [];
    let cursor = 0;
    while (brackets.length && brackets[0] < end) {
      const position = (brackets.shift() ?? start) - start;
      if (position > cursor) result.push({ value: value.slice(cursor, position), kind });
      result.push({ value: value[position], kind: "match" });
      cursor = position + 1;
    }
    if (cursor < value.length) result.push({ value: value.slice(cursor), kind });
    return result;
  });
}
