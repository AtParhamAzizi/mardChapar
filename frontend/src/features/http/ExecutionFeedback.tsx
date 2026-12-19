import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppFailure } from "../../services/http";
import type { RequestExecution } from "./requestExecution";
import { describeFailure, safeDetails } from "./requestFailures";

export function ExecutionStatus({ execution }: { execution: RequestExecution }) {
  const { startedAt, state } = execution;
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (state !== "running" || startedAt === undefined) return;
    const update = () => setElapsed(Math.max(0, performance.now() - startedAt));
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [startedAt, state]);
  return <div className="http-execution-status">
    <LoaderCircle size={14} className="http-execution-spinner" aria-hidden="true" />
    <span role="status">{state === "queued" ? "Waiting in queue…" : state === "cancelling" ? "Cancelling…" : state === "preparing" ? "Preparing request…" : "Sending…"}</span>
    {state === "running" && <code>{(elapsed / 1000).toFixed(1)} s</code>}
  </div>;
}

export function ExecutionFailure({ failure, previous, navigate, resend }: {
  failure: AppFailure;
  previous: boolean;
  navigate: (destination: NonNullable<ReturnType<typeof describeFailure>[2]>) => void;
  resend: () => void;
}) {
  const [copy, setCopy] = useState("");
  const [title, hint, destination] = describeFailure(failure);
  const cancelled = failure.code === "REQUEST_CANCELLED";
  return <section className={cancelled ? "http-editor http-execution-feedback" : "http-editor http-execution-feedback request-error"} aria-label="Last request attempt">
    <div role={cancelled ? "status" : "alert"}>
      <strong>{title}</strong>
      <p className="http-hint">{failure.message}</p>
      <p className="http-hint">{hint}</p>
      {previous && <p className="http-hint">The response pane shows the previous response.</p>}
    </div>
    <div className="http-execution-actions">
      {destination && <button className="button" type="button" onClick={() => navigate(destination)}>
        {destination === "URL" ? "Edit URL" : `Open ${destination.toLowerCase()}`}
      </button>}
      {(failure.retryable || cancelled) && <button className="button" type="button" onClick={resend}>{cancelled ? "Send again" : "Retry"}</button>}
    </div>
    <details>
      <summary>Technical details</summary>
      <pre>{safeDetails(failure)}</pre>
      <button className="button" type="button" onClick={() => {
        void navigator.clipboard.writeText(safeDetails(failure)).then(
          () => setCopy("Copied technical details."),
          () => setCopy("Could not copy technical details."),
        );
      }}>Copy technical details</button>
      {copy && <p role="status" className="http-hint">{copy}</p>}
    </details>
  </section>;
}
