import type { Authorization } from "../../services/http";

export function AuthorizationEditor({ authorization, disabled, onChange }: {
  authorization: Authorization; disabled: boolean; onChange: (value: Authorization) => void;
}) {
  return <div className="http-editor">
    <label className="http-label">Auth type
      <select className="http-input" value={authorization.kind} disabled={disabled} onChange={(event) => {
        const kind = event.target.value;
        if (kind === "basic") onChange({ kind, usernameVariable: "", passwordVariable: "" });
        else if (kind === "bearer") onChange({ kind, tokenVariable: "" });
        else onChange({ kind: "none" });
      }}>
        <option value="none">No Auth</option>
        <option value="basic">Basic Auth</option>
        <option value="bearer">Bearer Token</option>
      </select>
    </label>
    {authorization.kind === "none" ? <p className="http-hint">No generated Authorization header. You can still set headers manually.</p>
      : <p className="http-hint">Add credentials under Variables, then enter their variable names here. Saved requests keep the names only.</p>}
    {authorization.kind === "basic" && <>
      <VariableName label="Username variable" value={authorization.usernameVariable} disabled={disabled}
        onChange={(usernameVariable) => onChange({ ...authorization, usernameVariable })} />
      <VariableName label="Password variable" value={authorization.passwordVariable} disabled={disabled}
        onChange={(passwordVariable) => onChange({ ...authorization, passwordVariable })} />
    </>}
    {authorization.kind === "bearer" && <VariableName label="Token variable" value={authorization.tokenVariable} disabled={disabled}
      onChange={(tokenVariable) => onChange({ ...authorization, tokenVariable })} />}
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
