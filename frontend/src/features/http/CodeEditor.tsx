import { useEffect, useId, useMemo, useRef, useState } from "react";
import { editorGeometry } from "./autocomplete/coordinates";
import type { Stage } from "./autocomplete/protocol";
import { useIntelliSense } from "./autocomplete/useIntelliSense";
import type { VariableIndex } from "./autocomplete/variables";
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

export function CodeEditor({ label, value, edit, json, disabled, maxLength, placeholder, stage, variables }: {
  label: string; value: string; edit: (value: string) => void;
  json?: boolean; disabled: boolean; maxLength?: number; placeholder?: string;
  stage?: Stage; variables?: VariableIndex;
}) {
  const [error, setError] = useState("");
  const gutter = useRef<HTMLPreElement>(null);
  const paint = useRef<HTMLPreElement>(null);
  const listId = useId();
  const menu = useIntelliSense(value, edit, stage, variables);
  const list = useRef<HTMLDivElement>(null);
  const anchor = !disabled && menu.current && menu.input.current
    ? editorGeometry(menu.input.current).anchor(menu.current.position) : undefined;
  const item = menu.items[menu.selected];
  const detail = item?.signature || item?.description ? item : menu.current?.detail;
  useEffect(() => {
    const pane = list.current;
    const option = pane?.children[menu.selected] as HTMLElement | undefined;
    if (!pane || !option) return;
    if (option.offsetTop < pane.scrollTop) pane.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > pane.scrollTop + pane.clientHeight) {
      pane.scrollTop = option.offsetTop + option.offsetHeight - pane.clientHeight;
    }
  }, [menu.selected, menu.current]);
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
        <textarea className="http-code code-input" ref={menu.input} data-highlight={!!parts && !!value} aria-label={label}
          value={value} disabled={disabled} maxLength={maxLength} placeholder={placeholder}
          aria-autocomplete={stage || variables ? "list" : undefined}
          aria-controls={anchor && item ? listId : undefined}
          aria-activedescendant={anchor && item ? listId + "-" + menu.selected : undefined}
          wrap="off" spellCheck={false} onChange={(event) => {
            const field = event.target;
            setError("");
            edit(field.value);
            if (!(event.nativeEvent as InputEvent).isComposing) menu.schedule(field.value, field.selectionStart);
          }}
          onCompositionEnd={(event) => menu.schedule(event.currentTarget.value, event.currentTarget.selectionStart)}
          onKeyDown={menu.keyDown} onBlur={menu.dismiss} onMouseDown={menu.dismiss}
          onMouseMove={menu.mouseMove} onMouseLeave={menu.mouseLeave}
          onScroll={(event) => {
            menu.dismiss();
            if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop;
            if (paint.current) {
              paint.current.scrollTop = event.currentTarget.scrollTop;
              paint.current.scrollLeft = event.currentTarget.scrollLeft;
            }
          }} />
        {anchor && (item || detail) && <div className="code-intellisense" style={anchor} data-hover={menu.current?.hover || undefined}>
          {!!menu.items.length && <div className="code-completions" id={listId} ref={list} role="listbox" aria-label="Completions">
            {menu.items.map((option, index) => <div className="code-completion" key={option.name}
              id={listId + "-" + index} role="option" aria-selected={index === menu.selected}
              onMouseMove={() => menu.select(index)} onMouseDown={(event) => event.preventDefault()}
              onClick={() => menu.accept(option)}>
              <span className="code-completion-name">{option.name}</span>
              <span className="code-completion-kind">{option.source ?? option.kind}</span>
            </div>)}
          </div>}
          {detail && <div className="code-completion-detail" role={menu.current?.hover ? "tooltip" : undefined}>
            {detail.signature && <code>{detail.signature}</code>}
            {detail.description && <span>{detail.description}</span>}
          </div>}
        </div>}
      </div>
    </div>
  </div>;
}
