import { useState } from "react";
import type { Variables } from "../../services/http";
import { setTextVariable } from "./variableValues";

export function SessionVariables({ variables, disabled, onChange, environment = false, overrides, disabledVariables, onToggle, initialQuery }: {
  variables: Variables; disabled: boolean; onChange: (variables: Variables) => void; environment?: boolean; overrides?: Variables;
  disabledVariables?: string[];
  onToggle?: (name: string) => void;
  initialQuery?: string;
}) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState(initialQuery ?? "");
  const [editing, setEditing] = useState(false);
  const [removed, setRemoved] = useState<Variables>();
  const names = Object.keys(variables);
  const matches = names.filter((key) => key.toLowerCase().includes(query.trim().toLowerCase()));

  return <div className="http-editor">
    {environment
      ? <p className="http-hint">Session variables with the same name override these values. Clear a checkbox to turn off an environment variable and keep its value.</p>
      : <p className="http-hint">Session variables stay in this workspace and clear when the app closes. Add a variable here or set it with <code>mc.setvariable("name", value)</code>.</p>}
    <form className="http-editor" onSubmit={(event) => {
      event.preventDefault();
      try {
        onChange(setTextVariable(variables, name, value));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not set the variable.");
        return;
      }
      setName("");
      setValue("");
      setError("");
      setEditing(false);
    }}>
      <label className="http-label">Variable name
        <input className="http-input" value={name} maxLength={128} required disabled={disabled} readOnly={editing} spellCheck={false}
          onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="http-label">Variable value
        <input className="http-input" type="password" value={value} disabled={disabled} autoComplete="off"
          onChange={(event) => setValue(event.target.value)} />
      </label>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="http-workbench-actions">
        <button className="button self-start" disabled={disabled}>{editing ? "Save value" : "Set variable"}</button>
        {editing && <button type="button" className="button" onClick={() => { setName(""); setValue(""); setEditing(false); }}>Cancel edit</button>}
      </div>
    </form>
    {names.length ? <>
      <input type="search" className="http-input" aria-label="Filter variables" placeholder="Filter by variable name"
        value={query} onChange={(event) => setQuery(event.target.value)} />
      {!matches.length && <p className="http-hint" role="status">No variables match this filter.</p>}
      <ul className="http-variables">{matches.map((key) => <li key={key}>
        {onToggle && <input type="checkbox" aria-label={`Use variable ${key}`} checked={!disabledVariables?.includes(key)}
          disabled={disabled} onChange={() => onToggle(key)} />}
        <code>{`{{${key}}}`}</code>
        {disabledVariables?.includes(key) ? <span> · Off</span>
          : overrides && Object.hasOwn(overrides, key) && <span> · Overridden</span>}
        <button className="http-tab" type="button" aria-label={`Edit variable ${key}`} disabled={disabled} onClick={() => {
          setName(key); setValue(""); setEditing(true); setError("");
        }}>Edit</button>
        <button className="http-tab" type="button" aria-label={`Remove variable ${key}`} disabled={disabled} onClick={() => {
          setRemoved({ [key]: variables[key] });
          const next = { ...variables };
          delete next[key];
          onChange(next);
          setError("");
        }}>Remove</button>
      </li>)}</ul>
      <button className="button self-start" type="button" disabled={disabled} onClick={() => { setRemoved(variables); onChange({}); }}>Clear variables</button>
    </> : <p className="http-hint">{environment ? "No environment variables yet." : "No session variables yet."}</p>}
    {removed && !environment && <p className="http-hint" role="status">Session variables removed. <button className="button"
      type="button" disabled={disabled} onClick={() => { onChange({ ...removed, ...variables }); setRemoved(undefined); }}>Undo</button></p>}
  </div>;
}
