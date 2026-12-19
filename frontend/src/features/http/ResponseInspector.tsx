import { useEffect, useMemo, useRef, useState } from "react";
import type { HttpOutput } from "../../services/http";
import { ResponseExamples } from "./ResponseExamples";
import { ResponseTable } from "./ResponseTable";
import { RequestDiagnostics } from "./RequestDiagnostics";

type Panel = "Body" | "Headers" | "Cookies" | "Tests & logs" | "Visualize" | "Examples" | "Diagnostics";
const searchLimit = 2000;

function SearchableBody({ body, onCapture }: { body: string; onCapture?: (value: string) => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const preview = useRef<HTMLPreElement>(null);
  const highlight = useRef<HTMLElement>(null);
  const [selected, setSelected] = useState("");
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
      <input type="search" className="http-input" aria-label="Search response body" placeholder="Find in body"
        maxLength={256} value={query} onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
          if (event.key === "Escape") { setQuery(""); setIndex(0); }
        }} />
      <button className="button" type="button" disabled={!matches.length} onClick={() => move(-1)}>Previous</button>
      <button className="button" type="button" disabled={!matches.length} onClick={() => move(1)}>Next</button>
      <span className="http-hint" role="status">{query && (active ?
        (activeIndex + 1).toLocaleString() + " of " + matches.length.toLocaleString() + (capped ? "+ matches" : " matches") :
        "No matches")}</span>
    </div>
    <pre className="http-code http-preview" aria-label="Response body" tabIndex={0} ref={preview}
      onMouseUp={onCapture ? readSelection : undefined} onKeyUp={onCapture ? readSelection : undefined}>
      {active ? <>{body.slice(0, active.start)}<mark ref={highlight}>{body.slice(active.start, active.end)}</mark>{body.slice(active.end)}</> : body}
    </pre>
    {onCapture && <button className="button self-start" type="button" disabled={!selected}
      onClick={() => onCapture(selected)}>Save selection as variable</button>}
  </>;
}

export function ResponseInspector({ workspaceId, output, sending, requestId, captureAllowed, onCapture }: {
  workspaceId: number; output: HttpOutput | null; sending: boolean; requestId?: number; captureAllowed: boolean;
  onCapture: (value: string) => void;
}) {
  const [panel, setPanel] = useState<Panel>("Body");
  const [raw, setRaw] = useState(false);
  const response = output?.response ?? undefined;
  const isJson = response?.headers.some(({ name, value }) => name === "content-type" && value.includes("json"));
  const cookies = response?.headers.filter(({ name }) => name === "set-cookie") ?? [];
  const displayBody = useMemo(() => {
    if (!response || raw || !isJson || response.binary || response.truncated) return response?.body;
    try { return JSON.stringify(JSON.parse(response.body), null, 2); } catch { return response.body; }
  }, [response, raw, isJson]);
  const reports = output?.reports ?? [];
  const tests = reports.flatMap((report) => report.tests);
  const hasOutput = !!response || reports.length > 0;
  const panels: Panel[] = hasOutput ? ["Body", "Headers", "Cookies", "Tests & logs"] : [];
  if (response) panels.push("Visualize");
  if (output) panels.push("Diagnostics");
  if (requestId !== undefined) panels.push("Examples");
  const failed = tests.filter((test) => !test.passed).length;

  return (
    <section className="http-card" aria-label="HTTP response">
      <div className="http-card-heading">
        <h2>Response</h2>
        {response && <div className="http-response-meta" role="status">
          <strong className={response.status >= 400 ? "http-failed" : "http-passed"}>{response.status} {response.reason}</strong>
          {response.httpVersion && <span>{response.httpVersion}</span>}
          <span>{response.elapsedMs.toLocaleString()} ms</span>
          <span>{response.previewBytes.toLocaleString()} B{response.truncated ? " preview" : ""}</span>
          {tests.length > 0 && <span className={failed ? "http-failed" : "http-passed"}>{tests.length - failed}/{tests.length} tests passed</span>}
        </div>}
      </div>
      {!output && panel !== "Examples" && <p className="http-hint" role="status">{sending ? "Sending request…" : "Send a request to inspect its real response."}</p>}
      {panels.length > 0 && <div className="http-tabs" role="group" aria-label="Response sections">
            {panels.map((name) => <button className="http-tab" key={name} type="button"
              aria-pressed={panel === name} onClick={() => setPanel(name)}>{name}</button>)}
          </div>}
      {panel === "Examples" && requestId !== undefined && <ResponseExamples key={`${workspaceId}:${requestId}`}
        workspaceId={workspaceId} requestId={requestId} response={captureAllowed ? response : undefined} />}
      {panel === "Visualize" && response && <ResponseTable response={response} />}
      {panel === "Diagnostics" && output && <RequestDiagnostics output={output} />}
      {hasOutput && <>
          {panel === "Body" && (response ? <>
            {(response.truncated || response.binary) && <p className="http-hint">
              {response.binary ? "Binary response displayed as hex. " : ""}
              {response.truncated ? "Only the beginning of the response is available." : ""}
            </p>}
            {isJson && !response.truncated && !response.binary &&
              <label className="http-raw"><input type="checkbox" checked={raw} onChange={(event) => setRaw(event.target.checked)} /> Raw JSON</label>}
            {displayBody ? <SearchableBody key={raw ? "raw" : "formatted"} body={displayBody} onCapture={response.binary || sending ? undefined : onCapture} /> :
              <p className="http-hint">The response has no body.</p>}
          </> : <p className="http-hint">No HTTP response was received.</p>)}
          {panel === "Headers" && (response?.headers.length ? (
            <dl className="http-headers">
              {response.headers.map(({ name, value }, index) =>
                <div key={index}><dt>{name}</dt><dd>{value}</dd></div>)}
            </dl>
          ) : <p className="http-hint">No response headers.</p>)}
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
