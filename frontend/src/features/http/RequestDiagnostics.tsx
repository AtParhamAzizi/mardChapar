import type { HttpOutput } from "../../services/http";

const failureHints = {
  prepare: ["Request setup", "Check the URL, method, variable values, and request settings."],
  beforeScript: ["Pre-request script", "Open Pre-request and check script errors or console output."],
  exchange: ["Sending or reading the request", "Check that the server is reachable and that the URL uses the right scheme. For a private HTTPS server, verify the certificate and CA. Check the timeout and HTTP version in Settings."],
  afterScript: ["Post-response script", "The response is available. Check the Post-response script, Console Logs, and Tests."],
  complete: ["Completed", ""],
} satisfies Record<HttpOutput["phase"], [string, string]>;

function statusHint(status: number) {
  if (status === 401 || status === 403) return "Check the Authorization tab, credential permissions, and whether the endpoint expects a session cookie.";
  if (status === 404) return "Check the host, endpoint path, and path parameters.";
  if (status === 429) return "The server is rate limiting requests. Check the response headers for Retry-After.";
  if (status >= 500) return "The server reported an error. Check the response body and the server logs if available.";
  if (status >= 400) return "The server rejected the request. Inspect its response body and check the method, headers, and payload.";
  if (status >= 300 && status < 400 && status !== 304) return "The app does not follow redirects automatically. Check the Location header if the server supplied one.";
}

export function RequestDiagnostics({ output }: { output: HttpOutput }) {
  const response = output.response;
  const [phase, hint] = failureHints[output.phase];
  const responseHint = response && statusHint(response.status);
  return <div className="http-editor">
    <dl className="http-headers" aria-label="Request diagnostics">
      <div><dt>Result</dt><dd>{response ? `HTTP ${response.status} ${response.reason}`.trim() : phase}</dd></div>
      {output.failure && <div><dt>Execution error</dt><dd>{output.failure.code}</dd></div>}
      {!!output.queueMs && <div><dt>Wait before execution</dt><dd>{output.queueMs.toLocaleString()} ms</dd></div>}
      {response && <>
        <div><dt>HTTP version</dt><dd>{response.httpVersion || "Unknown"}</dd></div>
        <div><dt>Time to response headers</dt><dd>{response.headersMs.toLocaleString()} ms</dd></div>
        <div><dt>Through body preview</dt><dd>{response.elapsedMs.toLocaleString()} ms</dd></div>
      </>}
    </dl>
    {output.error && hint && <p className="http-hint">{hint}</p>}
    {responseHint && <p className="http-hint">{responseHint}</p>}
  </div>;
}
