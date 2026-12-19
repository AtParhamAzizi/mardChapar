export type Stage = "before" | "after" | "body";
export type Edit = { start: number; end: number; text: string };
export type Detail = { signature: string; description: string };
export type Suggestion = Edit & Detail & { name: string; kind: string; source?: string };
export type SyntaxSpan = { start: number; length: number; kind: string };
export type ScriptIssue = { start: number; length: number; message: string };
export type LanguageQuery = {
  stage: Stage;
  code: string;
  position: number;
} & (
  { action: "complete" | "hover" | "syntax" } |
  { action: "format" } | { action: "comment"; end: number } | { action: "detail"; name: string }
);
export type LanguageResult = {
  items: Suggestion[]; detail?: Detail; syntax?: SyntaxSpan[];
  issues?: ScriptIssue[]; changes?: Edit[];
};
