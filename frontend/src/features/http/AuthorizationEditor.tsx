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
        else if (kind === "hawk") onChange({ kind, idVariable: "", keyVariable: "", includePayloadHash: false });
        else if (kind === "awsSigV4") onChange({ kind, accessKeyVariable: "", secretKeyVariable: "", sessionTokenVariable: "", region: "us-east-1", service: "" });
        else if (kind === "edgeGrid") onChange({ kind, accessTokenVariable: "", clientTokenVariable: "", clientSecretVariable: "" });
        else if (kind === "atlassianAsap") onChange({ kind, issuer: "", audience: "", keyId: "", subject: "", privateKeyVariable: "" });
        else if (kind === "oauth1") onChange({ kind, consumerKeyVariable: "", consumerSecretVariable: "", tokenVariable: "", tokenSecretVariable: "" });
        else if (kind === "oauth2") onChange({ kind, tokenUrl: "", clientIdVariable: "", clientSecretVariable: "", scope: "", clientAuthentication: "basic" });
        else onChange({ kind: "none" });
      }}>
        <option value="none">No Auth</option>
        <option value="basic">Basic Auth</option>
        <option value="digest">Digest Auth</option>
        <option value="bearer">Bearer Token</option>
        <option value="apiKey">API Key</option>
        <option value="hawk">Hawk Authentication</option>
        <option value="awsSigV4">AWS Signature (SigV4)</option>
        <option value="edgeGrid">Akamai EdgeGrid</option>
        <option value="atlassianAsap">ASAP (Atlassian)</option>
        <option value="oauth1">OAuth 1.0</option>
        <option value="oauth2">OAuth 2.0 (Client Credentials)</option>
      </select>
    </label>
    {authorization.kind === "none" ? <p className="http-hint">No automatic credentials. You can still set headers or query parameters manually.</p>
      : <p className="http-hint">Add credentials under Variables, then enter their variable names here. Saved requests keep credential references only.</p>}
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
    {authorization.kind === "hawk" && <>
      <p className="http-hint">Signs with SHA-256 and generates a fresh timestamp and nonce on Send.</p>
      <VariableName label="Hawk ID variable" value={authorization.idVariable} disabled={disabled}
        onChange={(idVariable) => onChange({ ...authorization, idVariable })} />
      <VariableName label="Hawk key variable" value={authorization.keyVariable} disabled={disabled}
        onChange={(keyVariable) => onChange({ ...authorization, keyVariable })} />
      <label className="http-label">
        <input type="checkbox" checked={authorization.includePayloadHash} disabled={disabled}
          onChange={(event) => onChange({ ...authorization, includePayloadHash: event.target.checked })} />
        Include payload hash
      </label>
    </>}
    {authorization.kind === "awsSigV4" && <>
      <VariableName label="AWS access key variable" value={authorization.accessKeyVariable} disabled={disabled}
        onChange={(accessKeyVariable) => onChange({ ...authorization, accessKeyVariable })} />
      <VariableName label="AWS secret key variable" value={authorization.secretKeyVariable} disabled={disabled}
        onChange={(secretKeyVariable) => onChange({ ...authorization, secretKeyVariable })} />
      <VariableName label="Session token variable (temporary credentials)" value={authorization.sessionTokenVariable} disabled={disabled}
        onChange={(sessionTokenVariable) => onChange({ ...authorization, sessionTokenVariable })} />
      <label className="http-label">AWS region
        <input className="http-input" value={authorization.region} maxLength={64} spellCheck={false}
          placeholder="us-east-1" disabled={disabled} onChange={(event) => onChange({ ...authorization, region: event.target.value })} />
      </label>
      <label className="http-label">AWS service
        <input className="http-input" value={authorization.service} maxLength={64} spellCheck={false}
          placeholder="s3" disabled={disabled} onChange={(event) => onChange({ ...authorization, service: event.target.value })} />
      </label>
    </>}
    {authorization.kind === "edgeGrid" && <>
      <VariableName label="EdgeGrid access token variable" value={authorization.accessTokenVariable} disabled={disabled}
        onChange={(accessTokenVariable) => onChange({ ...authorization, accessTokenVariable })} />
      <VariableName label="EdgeGrid client token variable" value={authorization.clientTokenVariable} disabled={disabled}
        onChange={(clientTokenVariable) => onChange({ ...authorization, clientTokenVariable })} />
      <VariableName label="EdgeGrid client secret variable" value={authorization.clientSecretVariable} disabled={disabled}
        onChange={(clientSecretVariable) => onChange({ ...authorization, clientSecretVariable })} />
    </>}
    {authorization.kind === "atlassianAsap" && <>
      <p className="http-hint">Signs a fresh RS256 token on Send. Store your unencrypted RSA PKCS#8 key as single-line Base64 DER in a secret session variable.</p>
      <VariableName label="ASAP private key variable" value={authorization.privateKeyVariable} disabled={disabled}
        onChange={(privateKeyVariable) => onChange({ ...authorization, privateKeyVariable })} />
      {([
        ["issuer", "Issuer"], ["audience", "Audience"], ["keyId", "Key ID"], ["subject", "Subject (optional, defaults to issuer)"],
      ] as const).map(([field, label]) => <label className="http-label" key={field}>{label}
        <input className="http-input" value={authorization[field]} maxLength={512} spellCheck={false} autoComplete="off" disabled={disabled}
          onChange={(event) => onChange({ ...authorization, [field]: event.target.value })} />
      </label>)}
    </>}
    {authorization.kind === "oauth1" && <>
      <p className="http-hint">Signs each request with HMAC-SHA1 using credentials you already obtained from the provider.</p>
      <VariableName label="Consumer key variable" value={authorization.consumerKeyVariable} disabled={disabled}
        onChange={(consumerKeyVariable) => onChange({ ...authorization, consumerKeyVariable })} />
      <VariableName label="Consumer secret variable" value={authorization.consumerSecretVariable} disabled={disabled}
        onChange={(consumerSecretVariable) => onChange({ ...authorization, consumerSecretVariable })} />
      <VariableName label="Access token variable" value={authorization.tokenVariable} disabled={disabled}
        onChange={(tokenVariable) => onChange({ ...authorization, tokenVariable })} />
      <VariableName label="Token secret variable" value={authorization.tokenSecretVariable} disabled={disabled}
        onChange={(tokenSecretVariable) => onChange({ ...authorization, tokenSecretVariable })} />
    </>}
    {authorization.kind === "oauth2" && <>
      <p className="http-hint">Fetches a new access token on each Send, then uses it to authorize the API request.</p>
      <label className="http-label">Access token URL
        <input className="http-input" value={authorization.tokenUrl} maxLength={16384} spellCheck={false} autoComplete="off"
          placeholder="https://auth.example.com/token" disabled={disabled}
          onChange={(event) => onChange({ ...authorization, tokenUrl: event.target.value })} />
      </label>
      <VariableName label="Client ID variable" value={authorization.clientIdVariable} disabled={disabled}
        onChange={(clientIdVariable) => onChange({ ...authorization, clientIdVariable })} />
      <VariableName label="Client secret variable" value={authorization.clientSecretVariable} disabled={disabled}
        onChange={(clientSecretVariable) => onChange({ ...authorization, clientSecretVariable })} />
      <label className="http-label">Scope (optional)
        <input className="http-input" value={authorization.scope} maxLength={1024} spellCheck={false} autoComplete="off"
          placeholder="read write" disabled={disabled}
          onChange={(event) => onChange({ ...authorization, scope: event.target.value })} />
      </label>
      <label className="http-label">Send client credentials in
        <select className="http-input" value={authorization.clientAuthentication} disabled={disabled}
          onChange={(event) => onChange({ ...authorization, clientAuthentication: event.target.value === "body" ? "body" : "basic" })}>
          <option value="basic">Basic Auth header</option>
          <option value="body">Form body</option>
        </select>
      </label>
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
