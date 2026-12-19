import { useState } from "react";
import type { SessionEnvironment } from "./useHttpSessions";
import { CollectionDialog } from "./CollectionDialogs";
import { environmentNameError, readSharedEnvironment, shareEnvironment } from "./variableValues";

export function ShareEnvironment({ environment, onClose }: { environment: SessionEnvironment; onClose: () => void }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [output, setOutput] = useState("");
  const [status, setStatus] = useState("");
  return <CollectionDialog title="Share environment" busy={false} onClose={onClose}>
    <div className="http-editor">
      <p className="dialog-copy">Choose values to share from {environment.name}. The JSON contains the selected values in plain text. Leave credentials unchecked.</p>
      <fieldset className="http-editor">
        <legend className="http-label">Variables to share</legend>
        {Object.keys(environment.variables).map((name) => <label key={name} className="http-exchange-option">
          <input type="checkbox" checked={selected.includes(name)} onChange={(event) => {
            setSelected(event.target.checked ? [...selected, name] : selected.filter((key) => key !== name));
            setOutput("");
            setStatus("");
          }} />
          <code>{name}</code>
        </label>)}
      </fieldset>
      <button type="button" className="button self-start" disabled={!selected.length} onClick={() => {
        setOutput(shareEnvironment(environment.name, environment.variables, selected));
        setStatus("");
      }}>Prepare JSON</button>
      {output && <>
        <label className="http-label">Shared environment JSON
          <textarea className="http-input" rows={4} readOnly value={output} spellCheck={false} />
        </label>
        <button type="button" className="button self-start" onClick={async () => {
          try {
            await navigator.clipboard.writeText(output);
            setStatus("Environment JSON copied.");
          } catch {
            setStatus("Select the JSON and copy it using your system shortcut.");
          }
        }}>Copy JSON</button>
      </>}
      {status && <p className="http-hint" role="status">{status}</p>}
      <button type="button" className="button self-end" onClick={onClose}>Close</button>
    </div>
  </CollectionDialog>;
}

export function ImportEnvironment({ names, onClose, onImport }: {
  names: string[]; onClose: () => void; onImport: (environment: SessionEnvironment) => void;
}) {
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<SessionEnvironment>();
  return <CollectionDialog title="Import environment" busy={false} onClose={onClose}>
    <form className="http-editor" onSubmit={(event) => {
      event.preventDefault();
      if (!preview) {
        try {
          const parsed = readSharedEnvironment(text);
          setError("");
          setName(parsed.name);
          setPreview(parsed);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "Could not read the environment.");
        }
        return;
      }
      const invalid = environmentNameError(name, names);
      if (invalid) {
        setError(invalid);
        return;
      }
      onImport({ name: name.trim(), variables: preview.variables });
    }}>
      {preview ? <>
        <label className="http-label">Imported environment name
          <input className="http-input" required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <p className="dialog-copy">Review the names. Adding this environment keeps your current selection.</p>
        <ul className="http-variables">{Object.keys(preview.variables).map((key) => <li key={key}><code>{key}</code></li>)}</ul>
      </> : <label className="http-label">Shared environment JSON
        <textarea className="http-input" autoFocus required rows={6} maxLength={69632} value={text} spellCheck={false}
          onChange={(event) => setText(event.target.value)} />
      </label>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="http-workbench-actions justify-end">
        <button type="button" className="button" onClick={onClose}>Cancel</button>
        {preview && <button type="button" className="button" onClick={() => { setPreview(undefined); setError(""); }}>Back</button>}
        <button className="button primary">{preview ? "Add environment" : "Review JSON"}</button>
      </div>
    </form>
  </CollectionDialog>;
}
