import { useId, useRef, type ReactNode } from "react";
import { Braces, FlaskConical, Terminal } from "lucide-react";
import type { ScriptReport } from "../../services/http";

const tabs = [
  { name: "Variables", icon: Braces },
  { name: "Console Logs", icon: Terminal },
  { name: "Tests", icon: FlaskConical },
] as const;

export type RequestTool = (typeof tabs)[number]["name"];

export function RequestTools({ id, active, select, variables, reports, sending, previous }: {
  id: string; active: RequestTool; select: (tab: RequestTool) => void; variables: ReactNode;
  reports?: ScriptReport[]; sending: boolean; previous: boolean;
}) {
  const tabId = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const logs = active === "Console Logs";
  const stages = reports?.filter((report) => logs ? report.logs.length : report.tests.length) ?? [];
  const tests = reports?.flatMap((report) => report.tests) ?? [];
  const passed = tests.filter((test) => test.passed).length;

  return <aside id={id} className="request-tools" aria-label="Request tools">
    <div className="http-tabs request-tools-tabs" role="tablist" aria-label="Request tools tabs">
      {tabs.map(({ name, icon: Icon }, index) => <button key={name} ref={(element) => { buttons.current[index] = element; }}
        type="button" className="http-tab" role="tab" id={`${tabId}-${index}`} aria-selected={name === active}
        aria-controls={`${tabId}-panel-${index}`} tabIndex={name === active ? 0 : -1} onClick={() => select(name)}
        onKeyDown={(event) => {
          let next: number;
          switch (event.key) {
            case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
            case "ArrowRight": next = (index + 1) % tabs.length; break;
            case "Home": next = 0; break;
            case "End": next = tabs.length - 1; break;
            default: return;
          }
          event.preventDefault();
          select(tabs[next].name);
          buttons.current[next]?.focus();
        }}><Icon size={13} aria-hidden="true" /> {name}</button>)}
    </div>
    {tabs.map(({ name }, index) => <div key={name} hidden={active !== name} role="tabpanel" tabIndex={0}
      className="request-tool-content" id={`${tabId}-panel-${index}`} aria-labelledby={`${tabId}-${index}`}>
      {name === active && (name === "Variables" ? variables : <>
        {previous && stages.length > 0 && <p className="http-hint">Showing the previous run. The latest request was cancelled.</p>}
        {!logs && tests.length > 0 && <p className="request-test-summary">{passed} passed · {tests.length - passed} failed</p>}
        {stages.length > 0 ? <div className="http-reports">{stages.map(({ stage, logs: messages, tests: stageTests }) =>
          <section key={stage}>
            <h3>{stage}</h3>
            {logs ? <pre className="http-code http-preview" aria-label={`${stage} console output`} tabIndex={0}>{messages.join("\n")}</pre> :
              <ul className="http-tests">{stageTests.map(({ name, passed, message }, index) => <li key={index}>
                <strong className={passed ? "http-passed" : "http-failed"}>{passed ? "PASS" : "FAIL"}</strong>
                <span>{name}{message && <small>{message}</small>}</span>
              </li>)}</ul>}
          </section>)}</div> : <p className="http-hint" role="status">
          {sending ? "Waiting for script results…" : logs ? <>No console logs. Send a request with <code>console.log()</code> to see output here.</> :
            <>No test results. Add an assertion with <code>mc.test()</code> and send the request.</>}
        </p>}
      </>)}
    </div>)}
  </aside>;
}
