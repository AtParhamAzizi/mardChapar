import { Plus, Save, Send, Terminal } from "lucide-react";
import { useState } from "react";
import type { BodyMode, RequestDraft } from "../../services/http";
import { RequestFields } from "./RequestFields";
import { ResponseInspector } from "./ResponseInspector";
import { CurlPreview } from "./CurlPreview";
import { hasDraftEdits, type HttpSession } from "./useHttpSessions";
import "./http.css";

const standardMethods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "CONNECT", "TRACE"];
const bodyModes: [BodyMode, string][] = [
  ["none", "None"], ["json", "JSON"], ["text", "Text"], ["xml", "XML"], ["html", "HTML"],
  ["javascript", "JavaScript"], ["form", "URL-encoded"],
];
const sections = ["Query", "Path", "Headers", "Body", "Pre-request", "Post-response", "Variables", "Code"] as const;
const statusTest = 'mc.test("Status is 200", () => mc.response.status === 200);';

export function HttpWorkbench({ session, update, send, onNew, onSave, busy }: {
  session: HttpSession;
  update: (patch: Partial<HttpSession>) => void;
  send: () => void;
  onNew: () => void;
  onSave: () => void;
  busy: boolean;
}) {
  const [section, setSection] = useState<(typeof sections)[number]>("Query");
  const [custom, setCustom] = useState(!standardMethods.includes(session.request.method));
  const { request, before, after, variables, sending } = session;
  const names = Object.keys(variables);
  const patchRequest = (patch: Partial<RequestDraft>) => update({ request: { ...request, ...patch } });
  const isBefore = section === "Pre-request";

  return (
    <div className="http-workbench">
      <div className="section-heading">
        <div><div className="eyebrow http-eyebrow">REQUEST LAB</div><h1>HTTP client</h1>
          <p>Build requests, inspect responses, and test them with JavaScript.</p></div>
        <div className="http-workbench-actions">
          <button className="button" type="button" disabled={sending || busy} onClick={onNew}>
            <Plus size={16} aria-hidden="true" /> New request
          </button>
          <button className="button" type="button" disabled={sending || busy || !request.url.trim()} onClick={onSave}>
            <Save size={16} aria-hidden="true" /> Save request
          </button>
        </div>
      </div>
      <section className="http-card" aria-label="HTTP request">
        {session.saved && <p className="http-saved-label">
          <strong>{session.saved.name}</strong> · {hasDraftEdits(session) ? "Unsaved edits" : "Saved locally"}
        </p>}
        <form className="http-send" onSubmit={(event) => { event.preventDefault(); send(); }}>
          <select className="http-input http-method" aria-label="HTTP method" value={custom ? "custom" : request.method}
            disabled={sending} onChange={(event) => {
              const value = event.target.value;
              setCustom(value === "custom");
              patchRequest({ method: value === "custom" ? "" : value });
            }}>
            {standardMethods.map((method) => <option key={method}>{method}</option>)}
            <option value="custom">Custom</option>
          </select>
          {custom && <input className="http-input http-custom" aria-label="Custom HTTP method" placeholder="PROPFIND"
            value={request.method} onChange={(event) => patchRequest({ method: event.target.value })}
            required maxLength={32} disabled={sending} />}
          <input className="http-input http-url" aria-label="Request URL" placeholder="localhost:8080/api"
            value={request.url} onChange={(event) => patchRequest({ url: event.target.value })}
            spellCheck={false} autoComplete="off" disabled={sending} />
          <button className="button primary http-send-button" disabled={sending}><Send size={16} /> {sending ? "Sending…" : "Send"}</button>
        </form>
        <div className="http-tabs" role="group" aria-label="Request sections">
          {sections.map((name) => <button className="http-tab" key={name} type="button"
            aria-pressed={section === name} onClick={() => setSection(name)}>{name}</button>)}
        </div>
        {section === "Query" && <RequestFields title="Query parameters" fields={request.query}
          disabled={sending} onChange={(query) => patchRequest({ query })} />}
        {section === "Path" && <RequestFields title="Path parameters" fields={request.path}
          hint={<>Use <code>/customers/:id</code> in the URL, then add a row named <code>id</code>. Each value fills one path segment.</>}
          disabled={sending} onChange={(path) => patchRequest({ path })} />}
        {section === "Headers" && <RequestFields title="Headers" fields={request.headers}
          disabled={sending} onChange={(headers) => patchRequest({ headers })} />}
        {section === "Body" && (
          <div className="http-editor">
            <label className="http-label">Body format
              <select className="http-input" value={request.bodyMode} disabled={sending}
                onChange={(event) => patchRequest({ bodyMode: event.target.value as BodyMode })}>
                {bodyModes.map(([value, name]) => <option value={value} key={value}>{name}</option>)}
              </select>
            </label>
            {request.bodyMode !== "none" && <textarea className="http-input http-code" aria-label="Request body"
              value={request.body} onChange={(event) => patchRequest({ body: event.target.value })}
              placeholder={request.bodyMode === "form" ? "name=value&enabled=true" : "Enter request body"}
              spellCheck={false} disabled={sending} />}
          </div>
        )}
        {(isBefore || section === "Post-response") && (
          <div className="http-editor">
            <p className="http-hint"><Terminal size={15} aria-hidden="true" />{isBefore
              ? "Runs before Send. Set variables or edit mc.request."
              : "Runs after a response arrives. Read mc.response and assert with mc.test()."}</p>
            <textarea className="http-input http-code" aria-label={`${section} JavaScript`}
              value={isBefore ? before : after} onChange={(event) => update(isBefore ? { before: event.target.value } : { after: event.target.value })}
              placeholder={isBefore ? 'mc.setvariable("name", "Ada");' : 'mc.test("Status is 200", () => mc.response.status === 200);'}
              spellCheck={false} maxLength={65536} disabled={sending} />
            {!isBefore && <button className="button self-start" type="button"
              disabled={sending || after.includes(statusTest) || after.length + statusTest.length + 2 > 65536}
              onClick={() => update({ after: after.trim() ? `${after}\n\n${statusTest}` : statusTest })}>
              Insert status 200 test
            </button>}
          </div>
        )}
        {section === "Variables" && (
          <div className="http-editor">
            <p className="http-hint">Session variables are specific to this workspace and cleared when the app closes.
              Set them with <code>mc.setvariable("name", value)</code>.</p>
            {names.length ? <>
              <ul className="http-variables">{names.map((name) => <li key={name}><code>{`{{${name}}}`}</code></li>)}</ul>
              <button className="button self-start" type="button" disabled={sending} onClick={() => update({ variables: {} })}>Clear variables</button>
            </> : <p className="http-hint">No session variables yet.</p>}
          </div>
        )}
        {section === "Code" && <CurlPreview request={request} before={before} variables={variables} disabled={sending} />}
        <label className="http-timeout">Timeout (ms)
          <input className="http-input" type="number" min={100} max={120000} step={1} value={request.timeoutMs}
            onChange={(event) => patchRequest({ timeoutMs: Number(event.target.value) })} disabled={sending} />
        </label>
      </section>
      {session.error && <p role="alert" className="error">{session.error}</p>}
      {session.output?.analyticsWarning && <p role="status" className="http-hint">{session.output.analyticsWarning}</p>}
      <ResponseInspector output={session.output} sending={sending} />
    </div>
  );
}
