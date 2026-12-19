import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import type { Json, Variables } from "../../services/http";
import { setTextVariable } from "./variableValues";

function VariableValue({ name, value }: { name: string; value: Json }) {
  const [revealed, setRevealed] = useState<{ value: Json }>();
  const visible = revealed !== undefined && Object.is(revealed.value, value);
  return <div className="variable-value">
    <code className="variable-value-text" aria-label={visible ? undefined : "Value hidden"}>
      {visible ? typeof value !== "string" ? JSON.stringify(value) : value || "(empty)" : "••••••••"}
    </code>
    <button type="button" className="icon-button" aria-label={`${visible ? "Hide" : "Show"} value for ${name}`}
      title={visible ? "Hide value" : "Show value"} onClick={() => setRevealed(visible ? undefined : { value })}>
      {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
    </button>
  </div>;
}

export function SessionVariables({ variables, disabled, onChange, environment = false, overrides, disabledVariables, onToggle, onToggleMany, initialQuery }: {
  variables: Variables; disabled: boolean; onChange: (variables: Variables) => void; environment?: boolean; overrides?: Variables;
  disabledVariables?: string[];
  onToggle?: (name: string) => void;
  onToggleMany?: (names: string[], enabled: boolean) => void;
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
      ? <p className="http-hint">Workspace variables with the same name override these values. Clear a checkbox to turn off an environment variable and keep its value.</p>
      : <p className="http-hint">Variables are saved in this workspace until you remove them. Values are hidden by default and stored locally without encryption.</p>}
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
      {onToggleMany && matches.length > 1 && <div className="http-workbench-actions">
        <button type="button" className="button" disabled={disabled || !matches.some((key) => disabledVariables?.includes(key))}
          onClick={() => onToggleMany(matches, true)}>Enable shown</button>
        <button type="button" className="button" disabled={disabled || matches.every((key) => disabledVariables?.includes(key))}
          onClick={() => onToggleMany(matches, false)}>Disable shown</button>
      </div>}
      <ul className="http-variables">{matches.map((key) => <li key={key}>
        <div className="variable-name">
          {onToggle && <input type="checkbox" aria-label={`Use variable ${key}`} checked={!disabledVariables?.includes(key)}
            disabled={disabled} onChange={() => onToggle(key)} />}
          <code>{`{{${key}}}`}</code>
          {disabledVariables?.includes(key) ? <span>Off</span>
            : overrides && Object.hasOwn(overrides, key) && <span>Overridden</span>}
        </div>
        <VariableValue name={key} value={variables[key]} />
        <div className="variable-actions">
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
        </div>
      </li>)}</ul>
      <button className="button self-start" type="button" disabled={disabled} onClick={() => { setRemoved(variables); onChange({}); }}>Clear variables</button>
    </> : <p className="http-hint">{environment ? "No environment variables yet." : "No session variables yet."}</p>}
    {removed && !environment && <p className="http-hint" role="status">Workspace variables removed. <button className="button"
      type="button" disabled={disabled} onClick={() => { onChange({ ...removed, ...variables }); setRemoved(undefined); }}>Undo</button></p>}
  </div>;
}
