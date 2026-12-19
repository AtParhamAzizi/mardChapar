import { ChevronDown, Columns2, Ellipsis, PanelRight, Plus, Save, Send, Square, Terminal } from "lucide-react";
import { useNumericPreference, usePreference } from "../../app/usePreference";
import { useEffect, useMemo, useRef, useState } from "react";
import { clearSessionCookies, MAX_CA_FILE_BYTES, MAX_TEST_FILE_BYTES, type BodyMode, type HttpVersion, type RequestDraft } from "../../services/http";
import { errorMessage } from "../../services/workspaces";
import { AuthorizationEditor } from "./AuthorizationEditor";
import { SessionVariables } from "./SessionVariables";
import { EnvironmentEditor } from "./EnvironmentEditor";
import { VariableCapture } from "./VariableCapture";
import { inspectRequestVariables } from "./requestVariables";
import { enabledEnvironmentValues } from "./variableValues";
import { RequestFields } from "./RequestFields";
import { ResponseInspector } from "./ResponseInspector";
import { CodePreview } from "./CodePreview";
import { CodeEditor } from "./CodeEditor";
import { indexVariables } from "./autocomplete/variables";
import { hasDraftEdits, type HttpSession } from "./useHttpSessions";
import "./http.css";
import { queryFromUrl } from "./requestUrl";
import { ExecutionFailure, ExecutionStatus } from "./ExecutionFeedback";
import { resendingRequiresConfirmation } from "./requestFailures";
import { CollectionDialog } from "./CollectionDialogs";
import { RequestTools, type RequestTool } from "./RequestTools";

const standardMethods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "CONNECT", "TRACE"];
const bodyModes: [BodyMode, string][] = [
  ["none", "None"], ["json", "JSON"], ["text", "Text"], ["xml", "XML"], ["html", "HTML"],
  ["javascript", "JavaScript"], ["form", "URL-encoded"], ["binary", "Binary file"],
];
const sections = ["Query", "Path", "Authorization", "Headers", "Body", "Scripts", "Environments", "Settings", "Code"] as const;
const statusTest = 'mc.test("Status is 200", () => mc.response.status === 200);';

function RequestVariableList({ request, variables, environment }: {
  request: RequestDraft;
  variables: HttpSession["variables"];
  environment?: HttpSession["variables"];
}) {
  const references = inspectRequestVariables(request, variables, environment);
  return <details className="http-editor http-variable-pane" aria-label="Request variables">
    <summary>Variables used in this request ({references.length})</summary>
    <p className="http-hint">Sources reflect the draft before pre-request scripts run.</p>
    {references.length ? <ul className="http-variable-review">{references.map(({ name, fields, source, overrides, issue }) =>
      <li key={name}><code>{name}</code><span>{fields.join(", ")}</span>
        <strong>{source}{overrides ? " · Overrides environment" : ""}{issue ? ` · ${issue}` : ""}</strong></li>,
    )}</ul> : <p className="http-hint">This draft has no variable references.</p>}
  </details>;
}

export function HttpWorkbench({ workspaceId, session, update, send, cancel, onNew, onSave, busy, focusUrl, requestTool,
  showTools, openTool, toggleTools, onActions }: {
  workspaceId: number;
  session: HttpSession;
  update: (patch: Partial<HttpSession>) => void;
  send: () => void;
  cancel: () => void;
  onNew: () => void;
  onSave: () => void;
  busy: boolean;
  focusUrl: boolean;
  requestTool: RequestTool;
  showTools: boolean;
  openTool: (tool: RequestTool) => void;
  toggleTools: () => void;
  onActions: () => void;
}) {
  const [section, setSection] = useState<(typeof sections)[number]>("Query");
  const [script, setScript] = useState<"Pre-request" | "Post-response">("Pre-request");
  const [layout, setLayout] = usePreference("workbenchLayout", "stacked", ["stacked", "side"] as const);
  const [split, setSplit] = useNumericPreference("workbenchSplit", 52, 32, 68);
  const [responsePanel, setResponsePanel] = usePreference("responsePanel", "shown", ["shown", "hidden"] as const);
  const showResponse = responsePanel === "shown";
  const panels = useRef<HTMLDivElement>(null);
  const [custom, setCustom] = useState(!standardMethods.includes(session.request.method));
  const [fileError, setFileError] = useState("");
  const [caError, setCaError] = useState("");
  const [clearingCookies, setClearingCookies] = useState(false);
  const [cookieMessage, setCookieMessage] = useState<{ text: string; error?: boolean }>();
  const [capturedText, setCapturedText] = useState<string>();
  const [capturedName, setCapturedName] = useState("");
  const [confirmResend, setConfirmResend] = useState(false);
  const [focusTool, setFocusTool] = useState(false);
  useEffect(() => {
    if (!focusTool || !showTools) return;
    document.querySelector<HTMLButtonElement>('#workbench-tools [aria-selected="true"]')?.focus();
    setFocusTool(false);
  }, [focusTool, showTools, requestTool]);
  function revealTool(tool: RequestTool) {
    openTool(tool);
    setFocusTool(true);
  }
  const filePicker = useRef<HTMLInputElement>(null);
  const urlField = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focusUrl) urlField.current?.focus(); }, [focusUrl]);
  const caPicker = useRef<HTMLInputElement>(null);
  const { request, before, after, variables, sending, testFile, caFile } = session;
  const activeEnvironment = session.environments.find(({ name }) => name === session.activeEnvironment);
  const environmentVariables = useMemo(() => enabledEnvironmentValues(activeEnvironment), [activeEnvironment]);
  const completionVariables = useMemo(() => indexVariables(variables, environmentVariables), [variables, environmentVariables]);
  const urlReferences = useMemo(() => inspectRequestVariables(
    { ...request, query: [], path: [], headers: [], bodyMode: "none", authorization: { kind: "none" } },
    variables, environmentVariables,
  ), [request, variables, environmentVariables]);
  const missingUrlVariables = urlReferences.filter(({ source }) => source === "Missing").length;
  const patchRequest = (patch: Partial<RequestDraft>) => update({ request: { ...request, ...patch } });
  const isBefore = script === "Pre-request";
  const inlineQuery = useMemo(() => queryFromUrl(request.url), [request.url]);

  async function clearCookies() {
    setClearingCookies(true);
    try {
      await clearSessionCookies(workspaceId);
      setCookieMessage({ text: "Workspace cookies cleared." });
    } catch (cause) {
      setCookieMessage({ text: errorMessage(cause), error: true });
    } finally {
      setClearingCookies(false);
    }
  }

  return (
    <div className="http-workbench">
      <div className="request-toolbar">
        <div className="request-title"><h1>HTTP client</h1>
          {session.saved && <span title={session.saved.name}>{session.saved.name}</span>}</div>
        <div className="http-workbench-actions">
          <button className="button" type="button" disabled={sending || busy} onClick={onNew}>
            <Plus size={16} aria-hidden="true" /> New request
          </button>
          <button className="button" type="button" disabled={sending || busy || !request.url.trim()} onClick={onSave}>
            <Save size={16} aria-hidden="true" /> Save request
          </button>
          <button type="button" className="icon-button" title="Request actions" aria-label="Request actions"
            disabled={sending || busy} onClick={onActions}><Ellipsis size={17} aria-hidden="true" /></button>
          <button className="icon-button layout-toggle" type="button" aria-label="Side-by-side response" title="Side-by-side response"
            aria-pressed={layout === "side"} onClick={() => setLayout(layout === "side" ? "stacked" : "side")}><Columns2 size={17} /></button>
          <button type="button" className="icon-button" aria-expanded={showTools} aria-controls={showTools ? "workbench-tools" : undefined}
            aria-label={showTools ? "Hide request tools" : "Show request tools"}
            title={showTools ? "Hide request tools" : "Show request tools"} onClick={toggleTools}><PanelRight size={17} /></button>
          <button type="button" className="button" aria-expanded={showResponse} aria-controls="workbench-response"
            onClick={() => setResponsePanel(responsePanel === "shown" ? "hidden" : "shown")}>
            {showResponse ? "Hide response" : "Show response"}
          </button>
        </div>
      </div>
      <div className="workbench-layout" data-tools={showTools} data-side={showResponse && layout === "side"}>
      <div className="workbench-main">
      <div className="workbench-panels" data-layout={showResponse ? layout : "stacked"} ref={panels}
        style={{ gridTemplateColumns: showResponse && layout === "side" ? `minmax(0, ${split}fr) 9px minmax(0, ${100 - split}fr)` : undefined }}>
      <div className="workbench-request">
      <section className="http-card request-panel" aria-label="HTTP request">
        {!!session.environments.length && <label className="http-label active-environment">Environment
          <select className="http-input" aria-label="Request environment" disabled={sending} value={session.activeEnvironment}
            onChange={(event) => update({ activeEnvironment: event.target.value })}>
            <option value="">No environment</option>
            {session.environments.map(({ name }) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>}
        {session.saved && <p className="http-saved-label">
          <strong>{session.saved.name}</strong> · {hasDraftEdits(session) ? "Unsaved edits" : "Saved locally"}
        </p>}
        <form className="http-send" onSubmit={(event) => { event.preventDefault(); if (!clearingCookies && !sending) send(); }}>
          <div className="http-method-wrap"><select className="http-input http-method" aria-label="HTTP method" value={custom ? "custom" : request.method}
            disabled={sending} onChange={(event) => {
              const value = event.target.value;
              setCustom(value === "custom");
              patchRequest({ method: value === "custom" ? "" : value });
            }}>
            {standardMethods.map((method) => <option key={method}>{method}</option>)}
            <option value="custom">Custom</option>
          </select><ChevronDown size={13} aria-hidden="true" /></div>
          {custom && <input className="http-input http-custom" aria-label="Custom HTTP method" placeholder="PROPFIND"
            value={request.method} onChange={(event) => patchRequest({ method: event.target.value })}
            required maxLength={32} disabled={sending} />}
          <input className="http-input http-url" ref={urlField} aria-label="Request URL" placeholder="https://api.example.com/v1"
            value={request.url} onChange={(event) => patchRequest({ url: event.target.value })}
            spellCheck={false} autoComplete="off" disabled={sending} />
          {sending ? <button className="button http-send-button" type="button" onClick={cancel}
            disabled={session.execution?.state === "cancelling"} title="Cancel selected request (Escape)">
            <Square size={14} aria-hidden="true" /> {session.execution?.state === "cancelling" ? "Cancelling…" : "Cancel"}
          </button> : <button className="button primary http-send-button" disabled={clearingCookies}><Send size={16} aria-hidden="true" /> Send</button>}
        </form>
        {urlReferences.length > 0 && <details className="url-variable-preview">
          <summary>{missingUrlVariables ? `${missingUrlVariables} unresolved URL variable${missingUrlVariables === 1 ? "" : "s"}` : "URL variable preview"}</summary>
          <p className="http-hint">Resolution order: session → active environment → dynamic. Values are hidden; pre-request scripts can change the final URL.</p>
          <ul className="http-variable-review">{urlReferences.map(({ name, source, issue, overrides }) => <li key={name}>
            <code>{`{{${name}}}`}</code><span>{source}{overrides ? " · overrides environment" : ""}{issue ? ` · ${issue}` : ""}</span>
            {source === "Active environment" ? <button className="http-tab" type="button" onClick={() => setSection("Environments")}>View environment</button>
              : source !== "Dynamic" && <button className="http-tab" type="button" onClick={() => revealTool("Variables")}>View variables</button>}
          </li>)}</ul>
        </details>}
        {session.execution && <ExecutionStatus execution={session.execution} />}
        <div className="http-tabs" role="group" aria-label="Request sections">
          {sections.map((name) => <button className="http-tab" key={name} type="button"
            aria-pressed={section === name} onClick={() => setSection(name)}>{name === "Query" ? "Params" : name}</button>)}
        </div>
        {section === "Query" && <RequestFields title="Query parameters" fields={request.query}
          hint={inlineQuery && <><span>{inlineQuery.fields.length} in the URL. </span>
            <button type="button" className="button" disabled={sending}
              onClick={() => patchRequest({ url: inlineQuery.url, query: [...inlineQuery.fields, ...request.query] })}>Move URL query to Params</button></>}
          disabled={sending} onChange={(query) => patchRequest({ query })} />}
        {section === "Path" && <RequestFields title="Path parameters" fields={request.path}
          hint={<>Use <code>/customers/:id</code> in the URL, then add a row named <code>id</code>. Each value fills one path segment.</>}
          disabled={sending} onChange={(path) => patchRequest({ path })} />}
        {section === "Headers" && <RequestFields title="Headers" fields={request.headers}
          headerControls hint={<>Clear a checkbox to omit a row. An enabled <code>Content-Type</code> overrides the body default.</>}
          disabled={sending} onChange={(headers) => patchRequest({ headers })} />}
        {section === "Authorization" && <AuthorizationEditor authorization={request.authorization} disabled={sending}
          onChange={(authorization) => patchRequest({ authorization })} />}
        {section === "Body" && (
          <div className="http-editor">
            <label className="http-label">Body format
              <select className="http-input" value={request.bodyMode} disabled={sending}
                onChange={(event) => {
                  setFileError("");
                  update({ request: { ...request, bodyMode: event.target.value as BodyMode }, testFile: undefined });
                }}>
                {bodyModes.map(([value, name]) => <option value={value} key={value}>{name}</option>)}
              </select>
            </label>
            {request.bodyMode === "binary" ? <>
              <input ref={filePicker} type="file" hidden disabled={sending} onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                event.target.value = "";
                const tooLarge = file.size > MAX_TEST_FILE_BYTES;
                setFileError(tooLarge ? "Test files must be 1 MiB or smaller." : "");
                update({ testFile: tooLarge ? undefined : file });
              }} />
              <p className="http-hint">Send a local file as the raw request body (up to 1 MiB). Saved requests keep the format; select a file when you reopen them.</p>
              <div className="http-workbench-actions">
                <button className="button" type="button" disabled={sending} onClick={() => filePicker.current?.click()}>
                  {testFile ? "Change test file" : "Choose test file"}
                </button>
                {testFile && <button className="button" type="button" disabled={sending} onClick={() => update({ testFile: undefined })}>
                  Remove file
                </button>}
              </div>
              {fileError && <p className="error" role="alert">{fileError}</p>}
              <p className="http-file-name" role="status">{testFile ? <>{testFile.name} · {testFile.size.toLocaleString()} bytes</> : "No test file selected."}</p>
            </> : request.bodyMode !== "none" && <CodeEditor label="Request body"
              value={request.body} edit={(body) => patchRequest({ body })}
              json={request.bodyMode === "json"}
              snippet={request.bodyMode === "json" ? { label: "Insert JSON object", text: "{\n  \"key\": \"value\"\n}" } : undefined}
              placeholder={request.bodyMode === "form" ? "name=value&enabled=true" : "Enter request body"}
              stage={request.bodyMode === "javascript" ? "body" : undefined}
              variables={completionVariables} disabled={sending} />}
          </div>
        )}
        {section === "Scripts" && (
          <div className="http-editor">
            <div className="response-modes" role="group" aria-label="Script stage">
              {(["Pre-request", "Post-response"] as const).map((stage) =>
                <button type="button" className="http-tab" key={stage} aria-pressed={script === stage}
                  onClick={() => setScript(stage)}>{stage}</button>)}
            </div>
            <p className="http-hint"><Terminal size={15} aria-hidden="true" />{isBefore
              ? "Runs before Send. Set variables or edit mc.request."
              : "Runs after a response arrives. Read mc.response and assert with mc.test()."}</p>
          <CodeEditor key={script} label={`${script} JavaScript`}
              value={isBefore ? before : after} edit={(value) => update(isBefore ? { before: value } : { after: value })}
              placeholder={isBefore ? 'mc.setvariable("name", "Ada");' : 'mc.test("Status is 200", () => mc.response.status === 200);'}
              stage={isBefore ? "before" : "after"} variables={completionVariables} scriptWorkspace
              snippet={isBefore ? { label: "Insert variable script", text: 'mc.setvariable("name", "Ada");' } : undefined}
              maxLength={65536} disabled={sending} />
            {!isBefore && <button className="button self-start" type="button"
              disabled={sending || after.includes(statusTest) || after.length + statusTest.length + 2 > 65536}
              onClick={() => update({ after: after.trim() ? `${after}\n\n${statusTest}` : statusTest })}>
              Insert status 200 test
            </button>}
          </div>
        )}
        {section === "Environments" && <EnvironmentEditor environments={session.environments} active={session.activeEnvironment}
          overrides={variables} disabled={sending} onChange={(environments, activeEnvironment) => update({ environments, activeEnvironment })} />}
        {section === "Code" && <>
          <CodePreview request={request} before={before} variables={variables} environmentVariables={environmentVariables} disabled={sending} />
          {caFile && <p className="http-hint">Configure CA trust in the tool that runs the snippet. The selected CA file applies to Send.</p>}
          {session.useSessionCookies && <p className="http-hint">Generated code does not include session cookies.</p>}
        </>}
        {section === "Settings" && <div className="http-editor">
          <label className="http-label">HTTP version
            <select className="http-input" value={request.httpVersion} disabled={sending}
              onChange={(event) => patchRequest({ httpVersion: event.target.value as HttpVersion })}>
              <option value="auto">Auto</option>
              <option value="http1">HTTP/1.1</option>
            </select>
          </label>
          <p className="http-hint">Auto negotiates the version with the server. Choose HTTP/1.1 to troubleshoot compatibility.</p>
          <label className="http-timeout">Timeout (ms)
            <input className="http-input" type="number" min={100} max={120000} step={1} value={request.timeoutMs}
              onChange={(event) => patchRequest({ timeoutMs: Number(event.target.value) })} disabled={sending} />
          </label>
          <div className="http-editor">
            <label className="http-label">
              <input type="checkbox" checked={session.useSessionCookies ?? false} disabled={sending || clearingCookies}
                onChange={(event) => update({ useSessionCookies: event.target.checked })} />
              Use session cookies
            </label>
            <p className="http-hint">Keep cookies in memory for this workspace and reuse them for matching requests to the same origin. An explicit Cookie header takes precedence.</p>
            <button type="button" className="button self-start" disabled={sending || clearingCookies}
              onClick={() => void clearCookies()}>Clear workspace cookies</button>
            {cookieMessage && <p className={cookieMessage.error ? "error" : "http-hint"}
              role={cookieMessage.error ? "alert" : "status"}>{cookieMessage.text}</p>}
          </div>
          <div className="http-editor">
            <p className="http-hint">For a private HTTPS server, add a PEM CA file (up to 256 KiB). The app still verifies the hostname. Choose the file again when reopening the request.</p>
            <input ref={caPicker} type="file" accept=".pem,.crt,.cer" aria-label="CA certificate file" hidden disabled={sending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                event.target.value = "";
                const tooLarge = file.size > MAX_CA_FILE_BYTES;
                setCaError(tooLarge ? "CA files must be 256 KiB or smaller." : "");
                update({ caFile: tooLarge ? undefined : file });
              }} />
            <div className="http-workbench-actions">
              <button className="button" type="button" disabled={sending} onClick={() => caPicker.current?.click()}>
                {caFile ? "Change CA file" : "Choose CA file"}
              </button>
              {caFile && <button className="button" type="button" disabled={sending} onClick={() => update({ caFile: undefined })}>Remove CA file</button>}
            </div>
            {caError && <p className="error" role="alert">{caError}</p>}
            {caFile && <p className="http-file-name" role="status">Trusted for this request: {caFile.name}</p>}
          </div>
        </div>}
      </section>
      {session.error && <div className="request-error">
        <p role="alert" className="error">{session.error}</p>
        {(session.output?.phase === "beforeScript" || session.output?.phase === "afterScript") && <button type="button"
          className="button" onClick={() => { setScript(session.output?.phase === "beforeScript" ? "Pre-request" : "Post-response"); setSection("Scripts"); }}>
          Open failing script
        </button>}
      </div>}
      {session.output?.analyticsWarning && <p role="status" className="http-hint">{session.output.analyticsWarning}</p>}
      {!sending && session.lastAttempt?.failure && <ExecutionFailure key={session.lastAttempt.failure.code} failure={session.lastAttempt.failure}
        previous={session.lastAttempt.failure.code === "REQUEST_CANCELLED" && !!session.output?.response}
        navigate={(destination) => {
          if (destination === "URL") { urlField.current?.focus(); return; }
          if (destination === "Scripts") setScript(session.lastAttempt?.failure?.stage === "postResponseScript" ? "Post-response" : "Pre-request");
          setSection(destination);
        }} resend={() => {
          if (clearingCookies) return;
          if (resendingRequiresConfirmation(request.method, before)) setConfirmResend(true);
          else send();
        }} />}
      </div>
      {showResponse && layout === "side" && <div className="workbench-divider" role="separator" aria-label="Resize request and response"
        aria-orientation="vertical" aria-valuemin={32} aria-valuemax={68} aria-valuenow={split} tabIndex={0}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          setSplit((value) => Math.max(32, Math.min(68, value + (event.key === "ArrowLeft" ? -2 : 2))));
        }}
        onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const bounds = panels.current?.getBoundingClientRect();
          if (bounds) setSplit(Math.max(32, Math.min(68, Math.round((event.clientX - bounds.left) / bounds.width * 100))));
        }} />}
      <div id="workbench-response" hidden={!showResponse}>
      <ResponseInspector workspaceId={workspaceId} output={sending ? null : session.output} sending={sending} onViewTests={() => revealTool("Tests")}
        requestId={session.saved?.id} captureAllowed={!sending && session.responseRequestId === session.saved?.id && !!session.saved}
        onCapture={setCapturedText} />
      </div>
      </div>
      </div>
      {showTools && <RequestTools id="workbench-tools" active={requestTool} select={openTool} sending={sending}
        reports={sending ? undefined : session.output?.reports}
        previous={session.lastAttempt?.failure?.code === "REQUEST_CANCELLED"}
        variables={<>
          <RequestVariableList request={request} variables={variables} environment={environmentVariables} />
          <SessionVariables variables={variables} disabled={sending} onChange={(next) => update({ variables: next })} />
        </>} />}
      </div>
      {capturedName && <p role="status" className="http-hint">Saved session variable <code>{`{{${capturedName}}}`}</code>.</p>}
      {confirmResend && <CollectionDialog title="Send this request again?" busy={false} onClose={() => setConfirmResend(false)}>
        <p className="dialog-copy">The server may already have processed the previous attempt. Sending again could repeat its effects.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button className="button" type="button" autoFocus onClick={() => setConfirmResend(false)}>Keep editing</button>
          <button className="button primary" type="button" onClick={() => { setConfirmResend(false); if (!sending) send(); }}>Send again</button>
        </div>
      </CollectionDialog>}
      {capturedText !== undefined && <VariableCapture value={capturedText} variables={variables}
        onClose={() => setCapturedText(undefined)} onSave={(next, name) => {
          update({ variables: next });
          setCapturedName(name);
          setCapturedText(undefined);
        }} />}
    </div>
  );
}
