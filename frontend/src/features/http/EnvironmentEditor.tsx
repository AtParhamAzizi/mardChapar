import { useMemo, useState } from "react";
import type { Variables } from "../../services/http";
import { SessionVariables } from "./SessionVariables";
import { CollectionDialog } from "./CollectionDialogs";
import { ImportEnvironment, ShareEnvironment } from "./EnvironmentExchange";
import { environmentNameError, type SessionEnvironment } from "./variableValues";
import { compareEnvironments } from "./variableComparison";

const maxEnvironments = 16;

export function EnvironmentEditor({ environments, active, overrides, disabled, onChange, initialQuery }: {
  environments: SessionEnvironment[];
  active: string;
  overrides: Variables;
  disabled: boolean;
  initialQuery?: string;
  onChange: (environments: SessionEnvironment[], activeEnvironment: string) => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const [exchange, setExchange] = useState<"share" | "import">();
  const [imported, setImported] = useState("");
  const [naming, setNaming] = useState<"rename" | "duplicate">();
  const [comparison, setComparison] = useState("");
  const selected = environments.find((item) => item.name === active);
  const other = environments.find((item) => item.name === comparison && item !== selected);
  const differences = useMemo(() => selected && other ? compareEnvironments(selected, other).filter(({ status }) => status !== "Same") : [], [selected, other]);
  const atLimit = environments.length >= maxEnvironments;
  function updateSelected(environment: SessionEnvironment) {
    onChange(environments.map((item) => item === selected ? environment : item), environment.name);
  }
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
      if (disabled || atLimit) return;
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
        <input className="http-input" value={name} required maxLength={80} disabled={disabled || atLimit}
          onChange={(event) => setName(event.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      {atLimit && <p className="http-hint">This workspace can have up to {maxEnvironments} session environments.</p>}
      <button className="button self-start" disabled={disabled || atLimit}>Create environment</button>
    </form>
    <div className="http-workbench-actions">
      <button className="button" type="button" disabled={disabled || atLimit}
        onClick={() => { setImported(""); setExchange("import"); }}>Import environment</button>
      <button className="button" type="button" disabled={disabled || !selected || !Object.keys(selected.variables).length}
        onClick={() => { setImported(""); setExchange("share"); }}>Share environment</button>
      {selected && <>
        <button className="button" type="button" disabled={disabled}
          onClick={() => setNaming("rename")}>Rename environment</button>
        <button className="button" type="button" disabled={disabled || atLimit}
          onClick={() => setNaming("duplicate")}>Duplicate environment</button>
      </>}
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
      {environments.length > 1 && <details className="url-variable-preview">
        <summary>Compare environments</summary>
        <label className="http-label">Compare active environment with
          <select className="http-input" value={other?.name ?? ""} onChange={(event) => setComparison(event.target.value)}>
            <option value="">Select environment</option>
            {environments.filter((item) => item !== selected).map(({ name }) => <option key={name}>{name}</option>)}
          </select>
        </label>
        {other && (differences.length ? <ul className="http-variable-review">{differences.map(({ name, status }) =>
          <li key={name}><code>{name}</code><span>{status}</span></li>)}</ul> : <p className="http-hint" role="status">No differences.</p>)}
      </details>}
      {naming && <EnvironmentNameDialog mode={naming} selected={selected}
        names={environments.filter((item) => naming === "duplicate" || item !== selected).map((item) => item.name)}
        onClose={() => setNaming(undefined)} onSave={(nextName) => {
          if (naming === "rename") updateSelected({ ...selected, name: nextName });
          else if (!atLimit) {
            onChange([...environments, { ...selected, name: nextName, variables: { ...selected.variables },
              disabledVariables: selected.disabledVariables?.slice() }], active);
          }
          setNaming(undefined);
        }} />}
      <SessionVariables key={`${selected.name}:${initialQuery ?? ""}`} initialQuery={initialQuery}
        variables={selected.variables} disabled={disabled} environment overrides={overrides}
        disabledVariables={selected.disabledVariables}
        onToggleMany={(keys, enabled) => {
          const off = new Set(selected.disabledVariables);
          for (const key of keys) if (enabled) off.delete(key); else off.add(key);
          updateSelected({ ...selected, disabledVariables: [...off] });
        }} onToggle={(key) => {
          const off = selected.disabledVariables ?? [];
          updateSelected({ ...selected, disabledVariables: off.includes(key) ? off.filter((name) => name !== key) : [...off, key] });
        }}
        onChange={(variables) => updateSelected({ ...selected, variables,
          disabledVariables: selected.disabledVariables?.filter((key) => Object.hasOwn(variables, key)) })} />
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

function EnvironmentNameDialog({ mode, selected, names, onClose, onSave }: {
  mode: "rename" | "duplicate"; selected: SessionEnvironment; names: string[];
  onClose: () => void; onSave: (name: string) => void;
}) {
  const [name, setName] = useState(mode === "rename" ? selected.name : "");
  const [error, setError] = useState("");
  const title = mode === "rename" ? "Rename environment" : "Duplicate environment";
  return <CollectionDialog title={title} busy={false} onClose={onClose}>
    <form className="http-editor" onSubmit={(event) => {
      event.preventDefault();
      const invalid = environmentNameError(name, names);
      if (invalid) setError(invalid);
      else onSave(name.trim());
    }}>
      {mode === "duplicate" && <p className="dialog-copy">Copy the values and on/off settings from {selected.name}. Your active environment stays selected.</p>}
      <label className="http-label">Environment name
        <input className="http-input" autoFocus required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="http-workbench-actions justify-end">
        <button type="button" className="button" onClick={onClose}>Cancel</button>
        <button className="button primary">{mode === "rename" ? "Save name" : "Create copy"}</button>
      </div>
    </form>
  </CollectionDialog>;
}
