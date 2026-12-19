import { useState } from "react";
import type { Variables } from "../../services/http";

export function SessionVariables({ variables, disabled, onChange, environment = false, overrides }: {
  variables: Variables; disabled: boolean; onChange: (variables: Variables) => void; environment?: boolean; overrides?: Variables;
}) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const names = Object.keys(variables);
  const encoder = new TextEncoder();

  return <div className="http-editor">
    {environment
      ? <p className="http-hint">Session variables with the same name override these values.</p>
      : <p className="http-hint">Session variables stay in this workspace and clear when the app closes. Add a variable here or set it with <code>mc.setvariable("name", value)</code>.</p>}
    <form className="http-editor" onSubmit={(event) => {
      event.preventDefault();
      const key = name.trim();
      if (!key || encoder.encode(key).length > 128 || /[{}\p{Cc}]/u.test(key)) {
        setError("Use a variable name of 1 to 128 bytes without braces or control characters.");
        return;
      }
      const next = { ...variables, [key]: value };
      if (Object.keys(next).length > 128 || encoder.encode(JSON.stringify(next)).length > 65536) {
        setError("Keep variables within 128 entries and 64 KiB total.");
        return;
      }
      onChange(next);
      setName("");
      setValue("");
      setError("");
    }}>
      <label className="http-label">Variable name
        <input className="http-input" value={name} maxLength={128} required disabled={disabled} spellCheck={false}
          onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="http-label">Variable value
        <input className="http-input" type="password" value={value} disabled={disabled} autoComplete="off"
          onChange={(event) => setValue(event.target.value)} />
      </label>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="button self-start" disabled={disabled}>Set variable</button>
    </form>
    {names.length ? <>
      <ul className="http-variables">{names.map((key) => <li key={key}>
        <code>{`{{${key}}}`}</code>
        {overrides && Object.hasOwn(overrides, key) && <span> · Overridden</span>}
        <button className="http-tab" type="button" aria-label={`Remove variable ${key}`} disabled={disabled} onClick={() => {
          const next = { ...variables };
          delete next[key];
          onChange(next);
          setError("");
        }}>Remove</button>
      </li>)}</ul>
      <button className="button self-start" type="button" disabled={disabled} onClick={() => onChange({})}>Clear variables</button>
    </> : <p className="http-hint">{environment ? "No environment variables yet." : "No session variables yet."}</p>}
  </div>;
}
