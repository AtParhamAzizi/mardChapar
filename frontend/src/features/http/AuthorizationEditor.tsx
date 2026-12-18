import type { Authorization } from "../../services/http";

export function AuthorizationEditor({ authorization, disabled, onChange }: {
  authorization: Authorization; disabled: boolean; onChange: (value: Authorization) => void;
}) {
  return <div className="http-editor">
    <label className="http-label">Auth type
      <select className="http-input" value={authorization.kind} disabled={disabled} onChange={(event) => {
        const kind = event.target.value;
        if (kind === "basic" || kind === "digest") onChange({ kind, usernameVariable: "", passwordVariable: "" });
        else if (kind === "bearer") onChange({ kind, tokenVariable: "" });
        else if (kind === "apiKey") onChange({ kind, name: "", valueVariable: "", location: "header" });
        else onChange({ kind: "none" });
      }}>
        <option value="none">No Auth</option>
        <option value="basic">Basic Auth</option>
        <option value="digest">Digest Auth</option>
        <option value="bearer">Bearer Token</option>
        <option value="apiKey">API Key</option>
      </select>
    </label>
    {authorization.kind === "none" ? <p className="http-hint">No automatic credentials. You can still set headers or query parameters manually.</p>
      : <p className="http-hint">Add credentials under Variables, then enter their variable names here. Saved requests keep the names only.</p>}
    {(authorization.kind === "basic" || authorization.kind === "digest") && <>
      <VariableName label="Username variable" value={authorization.usernameVariable} disabled={disabled}
        onChange={(usernameVariable) => onChange({ ...authorization, usernameVariable })} />
      <VariableName label="Password variable" value={authorization.passwordVariable} disabled={disabled}
        onChange={(passwordVariable) => onChange({ ...authorization, passwordVariable })} />
    </>}
    {authorization.kind === "digest" && <p className="http-hint">The client reads the server’s Digest challenge and retries once. For requests with a body, choose an endpoint that requires authentication before applying changes.</p>}
    {authorization.kind === "bearer" && <VariableName label="Token variable" value={authorization.tokenVariable} disabled={disabled}
      onChange={(tokenVariable) => onChange({ ...authorization, tokenVariable })} />}
    {authorization.kind === "apiKey" && <>
      <p className="http-hint">Use the key name and location from your API’s documentation. Choose a header if the API supports either location.</p>
      <label className="http-label">Add key to
        <select className="http-input" value={authorization.location} disabled={disabled}
          onChange={(event) => onChange({ ...authorization, location: event.target.value === "query" ? "query" : "header" })}>
          <option value="header">Header</option>
          <option value="query">Query parameter</option>
        </select>
      </label>
      <label className="http-label">Key name
        <input className="http-input" value={authorization.name} maxLength={128} spellCheck={false} autoComplete="off"
          placeholder={authorization.location === "header" ? "X-API-Key" : "api_key"} disabled={disabled}
          onChange={(event) => onChange({ ...authorization, name: event.target.value })} />
      </label>
      <VariableName label="Key value variable" value={authorization.valueVariable} disabled={disabled}
        onChange={(valueVariable) => onChange({ ...authorization, valueVariable })} />
    </>}
  </div>;
}

function VariableName({ label, value, disabled, onChange }: {
  label: string; value: string; disabled: boolean; onChange: (value: string) => void;
}) {
  return <label className="http-label">{label}
    <input className="http-input" value={value} maxLength={128} spellCheck={false} autoComplete="off" disabled={disabled}
      onChange={(event) => onChange(event.target.value)} />
  </label>;
}
