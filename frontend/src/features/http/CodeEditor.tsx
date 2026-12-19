import { useMemo, useRef, useState } from "react";
import { formatJson } from "./formatJson";

export function jsonTokens(text: string) {
  const parts: { value: string; kind?: string }[] = [];
  let offset = 0;
  const token = /"(?:\\.|[^"\\])*"|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g;
  for (const match of text.matchAll(token)) {
    const start = match.index;
    const value = match[0];
    if (start > offset) parts.push({ value: text.slice(offset, start) });
    offset = start + value.length;
    const kind = value.startsWith('"') ? (/^\s*:/.test(text.slice(offset, offset + 128)) ? "key" : "string")
      : /^[\d-]/.test(value) ? "number" : "literal";
    parts.push({ value, kind });
    if (parts.length > 5000) return [{ value: text }];
  }
  if (offset < text.length) parts.push({ value: text.slice(offset) });
  return parts;
}

export function CodeEditor({ label, value, edit, json, disabled, maxLength, placeholder }: {
  label: string; value: string; edit: (value: string) => void;
  json?: boolean; disabled: boolean; maxLength?: number; placeholder?: string;
}) {
  const [error, setError] = useState("");
  const gutter = useRef<HTMLPreElement>(null);
  const paint = useRef<HTMLPreElement>(null);
  const parts = useMemo(() => json && value.length <= 65536 ? jsonTokens(value) : undefined, [json, value]);
  const lines = useMemo(() => Array.from({ length: Math.min(value.split("\n").length, 10000) },
    (_, index) => index + 1).join("\n"), [value]);
  return <div className="http-editor">
    {json && <div className="http-workbench-actions">
      <button type="button" className="button" disabled={disabled || !value.trim()} onClick={() => {
        try {
          const formatted = formatJson(value);
          edit(formatted);
          setError("");
        } catch (cause) { setError(cause instanceof SyntaxError ? "The body contains invalid JSON." : "The formatted body is too large."); }
      }}>Format JSON</button>
      {error && <span role="alert" className="http-failed">{error}</span>}
    </div>}
    <div className="code-editor">
      <pre className="code-gutter" aria-hidden="true" ref={gutter}>{lines}</pre>
      <div className="code-editing-area">
        {parts && <pre className="http-code code-paint" aria-hidden="true" ref={paint}>
          {parts.map(({ value, kind }, index) => kind ? <span className={`token-${kind}`} key={index}>{value}</span> : value)}{"\n"}
        </pre>}
        <textarea className="http-code code-input" data-highlight={!!parts && !!value} aria-label={label}
          value={value} disabled={disabled} maxLength={maxLength} placeholder={placeholder}
          wrap="off" spellCheck={false} onChange={(event) => { setError(""); edit(event.target.value); }}
          onScroll={(event) => {
            if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop;
            if (paint.current) {
              paint.current.scrollTop = event.currentTarget.scrollTop;
              paint.current.scrollLeft = event.currentTarget.scrollLeft;
            }
          }} />
      </div>
    </div>
  </div>;
}
