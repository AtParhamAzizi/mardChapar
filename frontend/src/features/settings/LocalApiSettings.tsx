import { useEffect, useState } from "react";
import { Network } from "lucide-react";
import { localApi, type LocalApiEndpoint } from "../../services/localApi";
import { errorMessage } from "../../services/workspaces";

export function LocalApiSettings() {
  const [endpoint, setEndpoint] = useState<LocalApiEndpoint | null>();
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;
    localApi("status").then(
      (result) => { if (mounted) setEndpoint(result); },
      (cause) => { if (mounted) setError(errorMessage(cause)); },
    );
    return () => { mounted = false; };
  }, []);

  async function change(action: "start" | "stop" | "status") {
    setBusy(true);
    setError("");
    setReveal(false);
    try {
      setEndpoint(await localApi(action));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="setting-card" aria-labelledby="local-api-title">
      <h2 className="flex items-center gap-2" id="local-api-title"><Network size={17} aria-hidden="true" /> Local API</h2>
      <p>Read workspace, collection, request, and analytics data from scripts on this device.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="setting-api-status" role="status">{endpoint ? "Running on loopback" : endpoint === null ? "Stopped" : error ? "Status unavailable" : "Checking status…"}</span>
        {endpoint !== undefined && <button className="button" type="button" disabled={busy}
          onClick={() => void change(endpoint ? "stop" : "start")}>{endpoint ? "Stop local API" : "Start local API"}</button>}
        {endpoint === undefined && error && <button className="button" type="button" disabled={busy}
          onClick={() => void change("status")}>Retry status</button>}
      </div>
      {endpoint && <div className="setting-api-fields">
        <label>Base URL<input value={endpoint.baseUrl} readOnly spellCheck={false} /></label>
        <label>API key<input type={reveal ? "text" : "password"} value={reveal ? endpoint.apiKey : ""}
          placeholder={reveal ? undefined : "Hidden"} readOnly aria-label="API key" spellCheck={false} autoComplete="off" /></label>
        <button className="button self-start" type="button" aria-pressed={reveal} disabled={busy}
          onClick={() => setReveal(!reveal)}>{reveal ? "Hide API key" : "Show API key"}</button>
        <p>Use the <code>X-API-Key</code> header with <code>GET /workspaces</code>, <code>GET /api-catalog/discovery-services</code>, or <code>GET /analytics-metadata</code>. The key changes each time the API starts.</p>
      </div>}
    </div>
  );
}
