import { useState } from "react";
import type { Variables } from "../../services/http";
import type { SessionEnvironment } from "./useHttpSessions";
import { SessionVariables } from "./SessionVariables";
import { CollectionDialog } from "./CollectionDialogs";
import { ImportEnvironment, ShareEnvironment } from "./EnvironmentExchange";
import { environmentNameError } from "./variableValues";

export function EnvironmentEditor({ environments, active, overrides, disabled, onChange }: {
  environments: SessionEnvironment[];
  active: string;
  overrides: Variables;
  disabled: boolean;
  onChange: (environments: SessionEnvironment[], activeEnvironment: string) => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const [exchange, setExchange] = useState<"share" | "import">();
  const [imported, setImported] = useState("");
  const selected = environments.find((item) => item.name === active);
  return <div className="http-editor">
    <p className="http-hint">Group values for targets such as local and staging. Environments stay in this workspace until the app closes.</p>
    <label className="http-label">Active environment
      <select className="http-input" disabled={disabled} value={active}
        onChange={(event) => onChange(environments, event.target.value)}>
        <option value="">No environment</option>
        {environments.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
      </select>
    </label>
    <form className="http-editor" onSubmit={(event) => {
      event.preventDefault();
      if (disabled || environments.length >= 16) return;
      const invalid = environmentNameError(name, environments.map((item) => item.name));
      if (invalid) setError(invalid);
      else {
        const trimmed = name.trim();
        onChange([...environments, { name: trimmed, variables: {} }], trimmed);
        setName("");
        setError("");
      }
    }}>
      <label className="http-label">New environment name
        <input className="http-input" value={name} required maxLength={80} disabled={disabled || environments.length >= 16}
          onChange={(event) => setName(event.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      {environments.length >= 16 && <p className="http-hint">This workspace can have up to 16 session environments.</p>}
      <button className="button self-start" disabled={disabled || environments.length >= 16}>Create environment</button>
    </form>
    <div className="http-workbench-actions">
      <button className="button" type="button" disabled={disabled || environments.length >= 16}
        onClick={() => { setImported(""); setExchange("import"); }}>Import environment</button>
      <button className="button" type="button" disabled={disabled || !selected || !Object.keys(selected.variables).length}
        onClick={() => { setImported(""); setExchange("share"); }}>Share environment</button>
    </div>
    {imported && <p className="http-hint" role="status">Imported {imported}.</p>}
    {exchange === "share" && selected && <ShareEnvironment environment={selected} onClose={() => setExchange(undefined)} />}
    {exchange === "import" && <ImportEnvironment names={environments.map((item) => item.name)}
      onClose={() => setExchange(undefined)} onImport={(environment) => {
        onChange([...environments, environment], active);
        setExchange(undefined);
        setImported(environment.name);
      }} />}
    {selected && <>
      <SessionVariables key={selected.name} variables={selected.variables} disabled={disabled} environment overrides={overrides}
        onChange={(variables) => onChange(environments.map((item) => item === selected ? { ...item, variables } : item), active)} />
      <button type="button" className="button self-start" disabled={disabled} onClick={() => setRemoving(true)}>Delete environment</button>
      {removing && <CollectionDialog title="Delete environment?" busy={disabled} onClose={() => setRemoving(false)}>
        <p className="dialog-copy">Remove {selected.name} and its variables from this workspace session.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="button" autoFocus onClick={() => setRemoving(false)}>Cancel</button>
          <button type="button" className="button danger" disabled={disabled} onClick={() => {
            onChange(environments.filter((item) => item !== selected), "");
            setRemoving(false);
          }}>Delete environment</button>
        </div>
      </CollectionDialog>}
    </>}
  </div>;
}
