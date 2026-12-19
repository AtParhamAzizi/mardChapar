import { useEffect, useId, useMemo, useRef, useState } from "react";
import { editorGeometry } from "./autocomplete/coordinates";
import type { ScriptIssue, Stage, SyntaxSpan } from "./autocomplete/protocol";
import { requestLanguage } from "./autocomplete/client";
import { useIntelliSense } from "./autocomplete/useIntelliSense";
import type { VariableIndex } from "./autocomplete/variables";
import { formatJson } from "./formatJson";
import { applyEditorChanges, bracketPairs, editorPosition, findLiteral, indentNewline, jsonIssue, markBrackets, scriptTokens } from "./editorEditing";
import { usePreference } from "../../app/usePreference";
import { Search, WrapText } from "lucide-react";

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

export function CodeEditor({ label, value, edit, json, disabled, maxLength, placeholder, stage, variables, snippet, scriptWorkspace }: {
  label: string; value: string; edit: (value: string) => void;
  json?: boolean; disabled: boolean; maxLength?: number; placeholder?: string;
  stage?: Stage; variables?: VariableIndex;
  snippet?: { label: string; text: string };
  scriptWorkspace?: boolean;
}) {
  const [error, setError] = useState("");
  const [checkedCode, setCheckedCode] = useState("");
  const [classified, setClassified] = useState<{ code: string; syntax?: SyntaxSpan[]; issues?: ScriptIssue[] }>();
  const [caret, setCaret] = useState(-1);
  const [search, showSearch] = useState<"find" | "replace">();
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [searchStatus, setSearchStatus] = useState("");
  const [wrap, setWrap] = usePreference("editorWrap", "off", ["off", "on"] as const);
  const findField = useRef<HTMLInputElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const paint = useRef<HTMLPreElement>(null);
  const pendingEdit = useRef<() => void>(undefined);
  const listId = useId();
  const menu = useIntelliSense(value, edit, stage, variables);
  const list = useRef<HTMLDivElement>(null);
  const anchor = !disabled && menu.current && menu.input.current
    ? editorGeometry(menu.input.current).anchor(menu.current.position) : undefined;
  const item = menu.items[menu.selected];
  const detail = item?.signature || item?.description ? item : menu.current?.detail;
  const issue = useMemo(() => json && checkedCode === value ? jsonIssue(value) : undefined, [json, checkedCode, value]);
  const issueId = useId();
  const scriptIssues = scriptWorkspace && classified?.code === value ? classified.issues : undefined;
  useEffect(() => () => pendingEdit.current?.(), []);
  useEffect(() => {
    if (!json) return;
    const timer = window.setTimeout(() => setCheckedCode(value), 220);
    return () => window.clearTimeout(timer);
  }, [value, json]);
  useEffect(() => { if (search) findField.current?.focus(); }, [search]);
  useEffect(() => {
    if (!stage || !value || value.length > 65536) return;
    let cancel: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      cancel = requestLanguage({ action: "syntax", stage, code: value, position: 0 }, ({ syntax, issues }) => {
        setClassified({ code: value, syntax, issues });
      });
    }, 140);
    return () => { window.clearTimeout(timer); cancel?.(); };
  }, [value, stage]);
  function insert(text: string, from: number, to: number, caret = from + text.length, selectionEnd = caret) {
    const field = menu.input.current;
    if (!field || disabled || (maxLength !== undefined && value.length - (to - from) + text.length > maxLength)) return;
    menu.dismiss();
    field.focus();
    field.setSelectionRange(from, to);
    if (!document.execCommand("insertText", false, text)) {
      edit(value.slice(0, from) + text + value.slice(to));
      requestAnimationFrame(() => field.setSelectionRange(caret, selectionEnd));
    } else field.setSelectionRange(caret, selectionEnd);
    menu.dismiss();
    setError("");
  }
  function format() {
    try {
      const formatted = formatJson(value);
      insert(formatted, 0, value.length, Math.min(menu.input.current?.selectionStart ?? 0, formatted.length));
    } catch (cause) { setError(cause instanceof SyntaxError ? "Cannot format this body as strict JSON." : "The formatted body is too large."); }
  }
  function editScript(action: "format" | "comment") {
    const field = menu.input.current;
    if (!field || !stage || disabled || !value.trim()) return;
    const { selectionStart, selectionEnd } = field;
    pendingEdit.current?.();
    setError("");
    pendingEdit.current = requestLanguage({ action, stage, code: value, position: selectionStart, end: selectionEnd }, ({ changes }) => {
      pendingEdit.current = undefined;
      if (field !== menu.input.current || field.disabled || field.value !== value) return;
      if (action === "comment" && (field.selectionStart !== selectionStart || field.selectionEnd !== selectionEnd)) return;
      if (!changes) { setError("Fix JavaScript syntax errors before formatting."); return; }
      if (!changes.length) return;
      const next = applyEditorChanges(value, changes, field.selectionStart, field.selectionEnd);
      insert(next.text, 0, value.length, next.start, next.end);
    });
  }
  function locate(direction: number) {
    const field = menu.input.current;
    if (!field || !query) return;
    const match = findLiteral(value, query, direction < 0 ? field.selectionStart : field.selectionEnd, direction < 0);
    setSearchStatus(match ? "Match selected." : "No matches.");
    if (match) {
      field.focus();
      field.setSelectionRange(match.start, match.end);
    }
  }
  useEffect(() => {
    const pane = list.current;
    const option = pane?.children[menu.selected] as HTMLElement | undefined;
    if (!pane || !option) return;
    if (option.offsetTop < pane.scrollTop) pane.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > pane.scrollTop + pane.clientHeight) {
      pane.scrollTop = option.offsetTop + option.offsetHeight - pane.clientHeight;
    }
  }, [menu.selected, menu.current]);
  const syntax = classified?.code === value ? classified.syntax : undefined;
  const parts = useMemo(() => json && value.length <= 65536 ? jsonTokens(value) :
    syntax ? scriptTokens(value, syntax) : undefined, [json, value, syntax]);
  const pairs = useMemo(() => json || syntax ? bracketPairs(value, syntax) : undefined, [value, json, syntax]);
  const bracket = pairs?.has(caret - 1) ? caret - 1 : caret;
  const match = pairs?.get(bracket);
  const painted = useMemo(() => parts && match !== undefined ? markBrackets(parts, bracket, match) : parts, [parts, bracket, match]);
  const lines = useMemo(() => Array.from({ length: Math.min(value.split("\n").length, 10000) },
    (_, index) => index + 1).join("\n"), [value]);
  const location = editorPosition(value, Math.max(0, caret));
  return <div className={scriptWorkspace ? "http-editor script-workspace" : "http-editor"} onKeyDown={(event) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && (key === "f" || key === "h")) {
      event.preventDefault();
      event.stopPropagation();
      showSearch(key === "h" && !disabled ? "replace" : "find");
      findField.current?.focus();
    } else if (event.altKey && event.shiftKey && key === "f" && (json || scriptWorkspace) && !disabled) {
      event.preventDefault();
      if (json) format(); else editScript("format");
    } else if (scriptWorkspace && event.target === menu.input.current && !disabled &&
      (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key === "/") {
      event.preventDefault();
      event.stopPropagation();
      editScript("comment");
    } else if (key === "escape" && search) {
      event.preventDefault();
      event.stopPropagation();
      showSearch(undefined);
      menu.input.current?.focus();
    }
  }}>
    <div className="http-workbench-actions editor-tools">
      {json && <button type="button" className="button" disabled={disabled || !value.trim()}
        title="Format document (Alt + Shift + F)" onClick={format}>Format JSON</button>}
      {scriptWorkspace && <button type="button" className="button" disabled={disabled || !value.trim()}
        title="Format JavaScript (Alt + Shift + F)" onClick={() => editScript("format")}>Format JavaScript</button>}
      {snippet && <button type="button" className="button" disabled={disabled || !!value.trim()}
        onClick={() => insert(snippet.text, 0, value.length)}>{snippet.label}</button>}
      <button type="button" className="icon-button" title="Find in editor (Ctrl/Command + F)" aria-label="Find in editor"
        aria-expanded={!!search} onClick={() => showSearch(search ? undefined : "find")}><Search size={15} /></button>
      <button type="button" className="icon-button" title="Wrap editor lines" aria-label="Wrap editor lines" aria-pressed={wrap === "on"}
        onClick={() => setWrap(wrap === "on" ? "off" : "on")}><WrapText size={16} /></button>
    </div>
    {search && <div className="http-workbench-actions editor-find" role="search" aria-label="Find in editor">
      <input ref={findField} className="http-input" type="search" aria-label="Find text" value={query} maxLength={256}
        onChange={(event) => { setQuery(event.target.value); setSearchStatus(""); }}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); locate(event.shiftKey ? -1 : 1); } }} />
      <button className="button" type="button" disabled={!query} onClick={() => locate(-1)}>Previous</button>
      <button className="button" type="button" disabled={!query} onClick={() => locate(1)}>Next</button>
      {!disabled && search === "find" && <button className="button" type="button" onClick={() => showSearch("replace")}>Replace…</button>}
      {!disabled && search === "replace" && <>
        <input className="http-input" aria-label="Replacement text" value={replacement} onChange={(event) => setReplacement(event.target.value)} />
        <button className="button" type="button" disabled={!query} onClick={() => {
          const field = menu.input.current;
          if (!field) return;
          if (value.slice(field.selectionStart, field.selectionEnd) === query) insert(replacement, field.selectionStart, field.selectionEnd);
          else locate(1);
        }}>Replace match</button>
      </>}
      <button className="button" type="button" onClick={() => { showSearch(undefined); menu.input.current?.focus(); }}>Close find</button>
      {searchStatus && <span className="http-hint" role="status">{searchStatus}</span>}
    </div>}
    {(error || issue) && <p className="http-hint http-failed" role="status" id={issueId}>{error || issue}</p>}
    <div className="code-editor" data-wrap={wrap} data-invalid={!!issue || !!scriptIssues?.length || undefined}>
      <pre className="code-gutter" aria-hidden="true" ref={gutter}>{lines}</pre>
      <div className="code-editing-area">
        {painted && <pre className="http-code code-paint" aria-hidden="true" ref={paint}>
          {painted.map(({ value, kind }, index) => kind ? <span className={`token-${kind}`} key={index}>{value}</span> : value)}{"\n"}
        </pre>}
        <textarea className="http-code code-input" ref={menu.input} data-highlight={!!painted && !!value} aria-label={label}
          value={value} disabled={disabled} maxLength={maxLength} placeholder={placeholder}
          aria-invalid={!!issue || !!scriptIssues?.length || undefined}
          aria-describedby={error || issue || scriptIssues?.length ? issueId : undefined}
          aria-autocomplete={stage || variables ? "list" : undefined}
          aria-controls={anchor && item ? listId : undefined}
          aria-activedescendant={anchor && item ? listId + "-" + menu.selected : undefined}
          wrap={wrap === "on" ? "soft" : "off"} spellCheck={false} onChange={(event) => {
            const field = event.target;
            setError("");
            edit(field.value);
            if (!(event.nativeEvent as InputEvent).isComposing) menu.schedule(field.value, field.selectionStart);
          }}
          onCompositionEnd={(event) => menu.schedule(event.currentTarget.value, event.currentTarget.selectionStart)}
          onSelect={({ currentTarget }) => {
            if (currentTarget.value === value) setCaret(currentTarget.selectionEnd);
          }}
          onKeyDown={(event) => {
            menu.keyDown(event);
            if (event.defaultPrevented || event.nativeEvent.isComposing || !(stage || json) ||
                event.key !== "Enter" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            const { selectionStart, selectionEnd } = event.currentTarget;
            const newline = indentNewline(value, selectionStart, selectionEnd);
            event.preventDefault();
            insert(newline.text, selectionStart, selectionEnd, newline.caret);
          }} onBlur={menu.dismiss} onMouseDown={menu.dismiss}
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
    {scriptWorkspace && <div className="script-editor-status">
      <span>JavaScript</span><span>Ln {location.line}, Col {location.column}</span>
    </div>}
    {!!scriptIssues?.length && <div id={error || issue ? undefined : issueId} className="script-issues" aria-label="JavaScript syntax errors">
      {scriptIssues.map(({ start, length, message }, index) => {
        const { line, column } = editorPosition(value, start);
        return <button className="http-tab http-failed" type="button" key={index} disabled={disabled} onClick={() => {
          const field = menu.input.current;
          if (!field) return;
          field.focus();
          field.setSelectionRange(start, start + length);
          const lineHeight = Number.parseFloat(getComputedStyle(field).lineHeight);
          if (wrap === "off" && Number.isFinite(lineHeight)) field.scrollTop = Math.max(0, (line - 3) * lineHeight);
        }}><code>{line}:{column}</code> {message}</button>;
      })}
    </div>}
  </div>;
}
