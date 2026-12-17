import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { errorMessage } from "../../services/workspaces";
import "./analytics.css";

const ranges = [
  ["last_7_days", "Last 7 days"], ["last_30_days", "Last 30 days"],
  ["last_180_days", "Last 180 days"], ["last_1_year", "Last 365 days"],
] as const;
type Range = typeof ranges[number][0];
type Action = { kind: "read" | "clear" } | { kind: "setRecording"; enabled: boolean };
type Totals = { calls: number; transportErrors: number; successfulCalls: number; averageDurationMs: number | null };
type Dashboard = {
  recording: boolean;
  totals: Totals;
  successRate: number | null;
  days: (Totals & { day: string })[];
  statuses: { status: number; calls: number }[];
};

const analytics = (workspaceId: number, range: Range, action: Action) =>
  invoke<Dashboard>("workspace_analytics", { workspaceId, range, action });
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const display = (value: number | null, unit: string) => value === null ? "—" : number.format(value) + unit;

export function Analytics({ workspaceId, workspaceName }: { workspaceId: number; workspaceName: string }) {
  const [range, setRange] = useState<Range>("last_30_days");
  const [report, setReport] = useState<Dashboard>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    let current = true;
    analytics(workspaceId, range, { kind: "read" }).then(
      (result) => { if (current) setReport(result); },
      (cause) => { if (current) setError(errorMessage(cause)); },
    );
    return () => { current = false; };
  }, [workspaceId, range, revision]);

  async function update(action: Action) {
    setBusy(true);
    setError("");
    try {
      setReport(await analytics(workspaceId, range, action));
      setConfirmClear(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="section analytics">
      <div className="section-heading">
        <div><h1>Analytics</h1><p>Local HTTP activity for {workspaceName}.</p></div>
        <button className="button" type="button" disabled={busy} onClick={() => {
          setReport(undefined); setError(""); setConfirmClear(false); setRevision((value) => value + 1);
        }}>Refresh analytics</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!report && !error && <p role="status">Loading analytics…</p>}
      {report && <>
        <div className="setting-card analytics-controls">
          <div><strong>{report.recording ? "Recording on" : "Recording off"}</strong>
            <p>Recording is optional and stores daily counts and timing totals on this device.</p></div>
          <button className="button" type="button" disabled={busy} onClick={() =>
            void update({ kind: "setRecording", enabled: !report.recording })}>
            {report.recording ? "Stop recording" : "Start recording"}
          </button>
          <label>Time range <select value={range} disabled={busy} onChange={(event) => {
            setReport(undefined); setError(""); setConfirmClear(false); setRange(event.target.value as Range);
          }}>
            {ranges.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </div>
        <dl className="analytics-totals" aria-label="Analytics totals">
          <div className="setting-card"><dt>API calls</dt><dd data-metric="calls">{number.format(report.totals.calls)}</dd></div>
          <div className="setting-card"><dt>Success rate</dt><dd>{display(report.successRate, "%")}</dd></div>
          <div className="setting-card"><dt>Transport errors</dt><dd>{number.format(report.totals.transportErrors)}</dd></div>
          <div className="setting-card"><dt>Average duration</dt><dd>{display(report.totals.averageDurationMs, " ms")}</dd></div>
        </dl>
        {report.totals.calls ? <Activity report={report} /> :
          <p className="setting-card">No activity in this range. Enable recording and send an HTTP request to see data here.</p>}
        <div className="analytics-clear">
          {confirmClear ? <>
            <p>Clear this workspace’s analytics across all dates?</p>
            <button className="button" type="button" disabled={busy} onClick={() => setConfirmClear(false)}>Keep data</button>
            <button className="button danger" type="button" disabled={busy} onClick={() => void update({ kind: "clear" })}>Clear all analytics</button>
          </> : <button className="button" type="button" disabled={busy} onClick={() => setConfirmClear(true)}>Clear analytics…</button>}
        </div>
      </>}
    </section>
  );
}

function Activity({ report }: { report: Dashboard }) {
  const peak = Math.max(1, ...report.days.map((entry) => entry.calls));
  return (
    <div className="analytics-breakdowns">
      <section className="setting-card">
        <h2>Calls by day (UTC)</h2>
        <div className="analytics-table">
          <table aria-label="API calls by day"><thead><tr><th>Date</th><th>Calls</th><th>Relative volume</th></tr></thead><tbody>
            {report.days.map(({ day, calls }) => <tr key={day}><td>{day}</td><td>{number.format(calls)}</td>
              <td><meter aria-label={`Calls on ${day}`} value={calls} max={peak} /></td></tr>)}
          </tbody></table>
        </div>
      </section>
      <section className="setting-card">
        <h2>Response status</h2>
        {report.statuses.length ? <div className="analytics-table">
          <table aria-label="HTTP response statuses"><thead><tr><th>Status</th><th>Calls</th></tr></thead><tbody>
            {report.statuses.map(({ status, calls }) => <tr key={status}><td>{status}</td><td>{number.format(calls)}</td></tr>)}
          </tbody></table>
        </div> : <p>No HTTP responses in this range.</p>}
      </section>
    </div>
  );
}
