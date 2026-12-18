import { useMemo, useState } from "react";
import type { HttpOutput } from "../../services/http";

type Panel = "Body" | "Headers" | "Tests & logs";
const panels: Panel[] = ["Body", "Headers", "Tests & logs"];

export function ResponseInspector({ output, sending }: { output: HttpOutput | null; sending: boolean }) {
  const [panel, setPanel] = useState<Panel>("Body");
  const [raw, setRaw] = useState(false);
  const response = output?.response;
  const isJson = response?.headers.some(({ name, value }) => name === "content-type" && value.includes("json"));
  const displayBody = useMemo(() => {
    if (!response || raw || !isJson || response.binary || response.truncated) return response?.body;
    try { return JSON.stringify(JSON.parse(response.body), null, 2); } catch { return response.body; }
  }, [response, raw, isJson]);
  const tests = output?.reports.flatMap((report) => report.tests) ?? [];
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
      {!output && <p className="http-hint" role="status">{sending ? "Sending request…" : "Send a request to inspect its real response."}</p>}
      {output && (response || output.reports.length > 0) && (
        <>
          <div className="http-tabs" role="group" aria-label="Response sections">
            {panels.map((name) => <button className="http-tab" key={name} type="button"
              aria-pressed={panel === name} onClick={() => setPanel(name)}>{name}</button>)}
          </div>
          {panel === "Body" && (response ? <>
            {(response.truncated || response.binary) && <p className="http-hint">
              {response.binary ? "Binary response displayed as hex. " : ""}
              {response.truncated ? "Only the beginning of the response is available." : ""}
            </p>}
            {isJson && !response.truncated && !response.binary &&
              <label className="http-raw"><input type="checkbox" checked={raw} onChange={(event) => setRaw(event.target.checked)} /> Raw JSON</label>}
            {displayBody ? <pre className="http-code http-preview" aria-label="Response body" tabIndex={0}>{displayBody}</pre> :
              <p className="http-hint">The response has no body.</p>}
          </> : <p className="http-hint">No HTTP response was received.</p>)}
          {panel === "Headers" && (response?.headers.length ? (
            <dl className="http-headers">
              {response.headers.map(({ name, value }, index) =>
                <div key={index}><dt>{name}</dt><dd>{value}</dd></div>)}
            </dl>
          ) : <p className="http-hint">No response headers.</p>)}
          {panel === "Tests & logs" && (output.reports.length ? (
            <div className="http-reports">
              {output.reports.map(({ stage, logs, tests: stageTests }) => (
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
      )}
    </section>
  );
}
