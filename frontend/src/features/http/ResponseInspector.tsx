import { useEffect, useMemo, useRef, useState } from "react";
import { Braces, Copy, Download, Search, WrapText } from "lucide-react";
import { usePreference } from "../../app/usePreference";
import type { HttpOutput, Json } from "../../services/http";
import { ResponseExamples } from "./ResponseExamples";
import { ResponseTable } from "./ResponseTable";
import { RequestDiagnostics } from "./RequestDiagnostics";
import { jsonTokens } from "./CodeEditor";
import { JsonTree } from "./JsonTree";
import { formatJson } from "./formatJson";
import { markupTokens, smallPng } from "./responseMedia";

type Panel = "Body" | "Headers" | "Cookies" | "Timing" | "Tests & logs" | "Visualize" | "Examples" | "Diagnostics";
const searchLimit = 2000;

function SearchableBody({ body, syntax, onCapture }: { body: string; syntax?: "json" | "markup"; onCapture?: (value: string) => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const preview = useRef<HTMLPreElement>(null);
  const highlight = useRef<HTMLElement>(null);
  const [selected, setSelected] = useState("");
  const [wrap, setWrap] = usePreference("responseWrap", "off", ["off", "on"] as const);
  const [copyStatus, setCopyStatus] = useState("");
  const tokens = useMemo(() => syntax === "json" ? jsonTokens(body) : syntax === "markup" ? markupTokens(body) : undefined, [body, syntax]);
  const { matches, capped } = useMemo(() => {
    const matches: { start: number; end: number }[] = [];
    if (query) {
      const literal = query.replace(/[.*+?^$\{\}()|[\]\\]/g, "\\$&");
      for (const match of body.matchAll(new RegExp(literal, "giu"))) {
        if (matches.length === searchLimit) return { matches, capped: true };
        matches.push({ start: match.index, end: match.index + match[0].length });
      }
    }
    return { matches, capped: false };
  }, [body, query]);
  const activeIndex = Math.min(index, matches.length - 1);
  const active = matches[activeIndex];

  useEffect(() => {
    const target = highlight.current;
    const container = preview.current;
    if (!target || !container) return;
    const bounds = container.getBoundingClientRect();
    const match = target.getBoundingClientRect();
    if (match.top < bounds.top || match.bottom > bounds.top + container.clientHeight) {
      container.scrollTop += match.top - bounds.top - container.clientHeight / 2;
    }
    if (match.left < bounds.left || match.right > bounds.left + container.clientWidth) {
      container.scrollLeft += match.left - bounds.left - container.clientWidth / 2;
    }
  }, [body, active]);

  const move = (direction: number) => {
    if (matches.length) setIndex((activeIndex + direction + matches.length) % matches.length);
  };
  const readSelection = () => {
    const selection = window.getSelection();
    const region = preview.current;
    setSelected(selection?.anchorNode && selection.focusNode && region?.contains(selection.anchorNode) &&
      region.contains(selection.focusNode) ? selection.toString() : "");
  };
  return <>
    <div className="http-response-search">
      <Search size={15} aria-hidden="true" />
      <input type="search" className="http-input" aria-label="Search response body" placeholder="Find in body"
        maxLength={256} value={query} onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
          if (event.key === "Escape" && query) { event.preventDefault(); setQuery(""); setIndex(0); }
        }} />
      <button className="button" type="button" disabled={!matches.length} onClick={() => move(-1)}>Previous</button>
      <button className="button" type="button" disabled={!matches.length} onClick={() => move(1)}>Next</button>
      <span className="http-hint" role="status">{query && (active ?
        (activeIndex + 1).toLocaleString() + " of " + matches.length.toLocaleString() + (capped ? "+ matches" : " matches") :
        "No matches")}</span>
      <div className="response-text-actions">
        <button type="button" className="icon-button" aria-label="Wrap response lines" title="Wrap lines"
          aria-pressed={wrap === "on"} onClick={() => setWrap(wrap === "on" ? "off" : "on")}><WrapText size={16} /></button>
        <button type="button" className="icon-button" aria-label="Copy response body" title="Copy response body" onClick={async () => {
          try { await navigator.clipboard.writeText(body); setCopyStatus("Body copied."); }
          catch {
            if (preview.current) {
              const range = document.createRange();
              range.selectNodeContents(preview.current);
              const selection = window.getSelection();
              selection?.removeAllRanges();
              selection?.addRange(range);
            }
            setCopyStatus("Use your system shortcut to copy the selected body.");
          }
        }}><Copy size={15} /></button>
      </div>
    </div>
    <pre className="http-code http-preview" data-wrap={wrap} aria-label="Response body" tabIndex={0} ref={preview}
      onMouseUp={onCapture ? readSelection : undefined} onKeyUp={onCapture ? readSelection : undefined}>
      {active ? <>{body.slice(0, active.start)}<mark ref={highlight}>{body.slice(active.start, active.end)}</mark>{body.slice(active.end)}</>
        : tokens ? tokens.map(({ value, kind }, index) => kind ? <span className={`token-${kind}`} key={index}>{value}</span> : value)
        : body}
    </pre>
    {copyStatus && <p className="http-hint" role="status">{copyStatus}</p>}
    {onCapture && <button className="button self-start" type="button" disabled={!selected}
      onClick={() => onCapture(selected)}>Save selection as variable</button>}
  </>;
}

export function ResponseInspector({ workspaceId, output, sending, requestId, captureAllowed, onCapture, showConsole }: {
  workspaceId: number; output: HttpOutput | null; sending: boolean; requestId?: number; captureAllowed: boolean;
  onCapture: (value: string) => void;
  showConsole: number;
}) {
  const [panel, setPanel] = useState<Panel>("Body");
  useEffect(() => { if (showConsole) setPanel("Tests & logs"); }, [showConsole]);
  const [mode, setMode] = usePreference("responseMode", "Pretty", ["Pretty", "Raw", "Preview"] as const);
  const [copyTree, setCopyTree] = useState("");
  const response = output?.response ?? undefined;
  const contentType = response?.headers.find(({ name }) => name.toLowerCase() === "content-type")?.value;
  const parsed = useMemo((): { value: Json; pretty: string } | undefined => {
    if (!response || response.binary || response.truncated || !contentType?.toLowerCase().includes("json")) return;
    try {
      const value = JSON.parse(response.body) as Json;
      return { value, pretty: formatJson(response.body) };
    } catch { return undefined; }
  }, [response, contentType]);
  const cookies = response?.headers.filter(({ name }) => name === "set-cookie") ?? [];
  const displayBody = mode === "Pretty" && parsed ? parsed.pretty : response?.body;
  const image = useMemo(() => response && smallPng(response, contentType), [response, contentType]);
  const syntax = mode === "Pretty" ? parsed ? "json" : /\b(?:html|xml)\b/iu.test(contentType ?? "") ? "markup" : undefined : undefined;
  const reports = output?.reports ?? [];
  const tests = reports.flatMap((report) => report.tests);
  const hasOutput = !!response || reports.length > 0;
  const panels: Panel[] = hasOutput ? ["Body", "Headers", "Cookies", "Tests & logs"] : panel === "Tests & logs" ? ["Tests & logs"] : [];
  if (response) panels.push("Timing", "Visualize");
  if (output) panels.push("Diagnostics");
  if (requestId !== undefined) panels.push("Examples");
  const failed = tests.filter((test) => !test.passed).length;

  function download() {
    if (!response || response.truncated || response.binary) return;
    const url = URL.createObjectURL(new Blob([response.body], { type: "application/octet-stream" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = parsed ? "response.json" : "response.txt";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  return (
    <section className="http-card" aria-label="HTTP response">
      <div className="http-card-heading">
        <h2>Response</h2>
        {response && <div className="http-response-meta" role="status">
          <strong className={response.status >= 400 ? "http-failed" : "http-passed"}>{response.status} {response.reason}</strong>
          {response.httpVersion && <span>{response.httpVersion}</span>}
          <span>{response.elapsedMs.toLocaleString()} ms</span>
          <span>{response.previewBytes.toLocaleString()} B{response.truncated ? " preview" : ""}</span>
          {contentType && <span title={contentType}>{contentType.split(";")[0]}</span>}
          {tests.length > 0 && <span className={failed ? "http-failed" : "http-passed"}>{tests.length - failed}/{tests.length} tests passed</span>}
          {!response.truncated && !response.binary && !!response.body && <button className="icon-button" type="button"
            aria-label="Download response body" title="Download response body" onClick={download}><Download size={15} /></button>}
        </div>}
      </div>
      {!output && panel !== "Examples" && panel !== "Tests & logs" && <div className="response-empty" role="status">
        <Braces size={25} strokeWidth={1.4} aria-hidden="true" />
        <strong>{sending ? "Sending request…" : "No response yet"}</strong>
        {!sending && <span>Send a request to inspect its response. <kbd>Ctrl/⌘ Enter</kbd></span>}
      </div>}
      {panels.length > 0 && <div className="http-tabs" role="group" aria-label="Response sections">
            {panels.map((name) => <button className="http-tab" key={name} type="button"
              aria-pressed={panel === name} onClick={() => setPanel(name)}>{name}</button>)}
          </div>}
      {panel === "Examples" && requestId !== undefined && <ResponseExamples key={`${workspaceId}:${requestId}`}
        workspaceId={workspaceId} requestId={requestId} response={captureAllowed ? response : undefined} />}
      {panel === "Visualize" && response && <ResponseTable response={response} />}
      {panel === "Diagnostics" && output && <RequestDiagnostics output={output} />}
      {!hasOutput && panel === "Tests & logs" && <p className="http-hint">Send a request with a script that calls <code>console.log()</code> or <code>mc.test()</code>.</p>}
      {hasOutput && <>
          {panel === "Body" && (response ? <>
            {(response.truncated || response.binary) && <p className="http-hint">
              {response.binary ? "Binary response displayed as hex. " : ""}
              {response.truncated ? "Only the beginning of the response is available." : ""}
            </p>}
            <div className="response-modes" role="group" aria-label="Response body format">
              {(["Pretty", "Raw", "Preview"] as const).map((item) =>
                <button type="button" className="http-tab" key={item} aria-pressed={mode === item}
                  disabled={item === "Preview" && !parsed && !image} onClick={() => setMode(item)}>{item}</button>)}
            </div>
            {mode === "Preview" && parsed ? <div className="json-tree" aria-label="JSON preview" key={response.body}>
              <JsonTree value={parsed.value} onCopy={async (text, kind) => {
                try { await navigator.clipboard.writeText(text); setCopyTree(`Copied JSON ${kind}.`); }
                catch { setCopyTree("Could not access the clipboard."); }
              }} />
              <p className="http-hint" role="status">{copyTree}</p>
            </div> : mode === "Preview" && image ? <figure className="response-image">
              <img src={image} alt="PNG response" onError={(event) => { event.currentTarget.hidden = true; }} />
              <figcaption>PNG response · {response.previewBytes.toLocaleString()} bytes. Use Raw to inspect the original bytes.</figcaption>
            </figure> : displayBody ? <SearchableBody key={mode} body={displayBody} syntax={syntax}
              onCapture={response.binary || sending ? undefined : onCapture} /> :
              <p className="http-hint">The response has no body.</p>}
          </> : <p className="http-hint">No HTTP response was received.</p>)}
          {panel === "Headers" && (response?.headers.length ? (
            <dl className="http-headers">
              {response.headers.map(({ name, value }, index) =>
                <div key={index}><dt>{name}</dt><dd>{value}</dd></div>)}
            </dl>
          ) : <p className="http-hint">No response headers.</p>)}
          {panel === "Timing" && response && <dl className="http-headers" aria-label="Measured request timing">
            {typeof output?.queueMs === "number" && <div><dt>Queue</dt><dd>{output.queueMs.toLocaleString()} ms</dd></div>}
            <div><dt>Until response headers</dt><dd>{response.headersMs.toLocaleString()} ms</dd></div>
            <div><dt>{response.truncated ? "Read bounded preview" : "Read response body"}</dt>
              <dd>{Math.max(0, response.elapsedMs - response.headersMs).toLocaleString()} ms</dd></div>
            <div><dt>HTTP elapsed</dt><dd>{response.elapsedMs.toLocaleString()} ms</dd></div>
          </dl>}
          {panel === "Cookies" && (cookies.length ? <>
            <p className="http-hint">Cookies sent by the server. Use request Settings to control session cookie reuse.</p>
            <dl className="http-headers" aria-label="Response cookies">
              {cookies.map(({ value }, index) => {
                const [pair, ...attributes] = value.split(";").map((part) => part.trim());
                const equals = pair.indexOf("=");
                return <div key={index}>
                  <dt>{equals > 0 ? pair.slice(0, equals).trim() : "Set-Cookie"}</dt>
                  <dd>{equals > 0 ? pair.slice(equals + 1) || "(empty value)" : pair}
                    {attributes.some(Boolean) && <small className="http-cookie-attributes">{attributes.filter(Boolean).join("; ")}</small>}
                  </dd>
                </div>;
              })}
            </dl>
          </> : <p className="http-hint">No Set-Cookie headers in this response.</p>)}
          {panel === "Tests & logs" && (reports.length ? (
            <div className="http-reports">
              {reports.map(({ stage, logs, tests: stageTests }) => (
                <div key={stage}>
                  <h3>{stage}</h3>
                  <ul className="http-tests">
                    {stageTests.map(({ name, passed, message }, index) => <li key={index}>
                      <strong className={passed ? "http-passed" : "http-failed"}>{passed ? "PASS" : "FAIL"}</strong>
                      <span>{name}{message && <small>{message}</small>}</span>
                    </li>)}
                  </ul>
                  {logs.length > 0 && <pre className="http-code http-preview" tabIndex={0}>{logs.join("\n")}</pre>}
                  {!logs.length && !stageTests.length && <p className="http-hint">No tests or console output.</p>}
                </div>
              ))}
            </div>
          ) : <p className="http-hint">Add a script with <code>mc.test()</code> or <code>console.log()</code> to see results here.</p>)}
        </>
      }
    </section>
  );
}
