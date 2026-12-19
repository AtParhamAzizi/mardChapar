import { useState } from "react";
import type { Variables } from "../../services/http";
import { CollectionDialog } from "./CollectionDialogs";
import { setTextVariable } from "./variableValues";

export function VariableCapture({ value, variables, onClose, onSave }: {
  value: string; variables: Variables; onClose: () => void; onSave: (next: Variables, name: string) => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const key = name.trim();
  return <CollectionDialog title="Save selection as variable" busy={false} onClose={onClose}>
    <form onSubmit={(event) => {
      event.preventDefault();
      try {
        onSave(setTextVariable(variables, key, value), key);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not set the variable.");
      }
    }}>
      <p className="dialog-copy">The selected text will be stored in this workspace until the app closes.</p>
      <label className="dialog-field">Variable name
        <input name="captured-variable-name" autoFocus required maxLength={128} spellCheck={false}
          value={name} onChange={(event) => { setName(event.target.value); setError(""); }} />
      </label>
      {key && <p className="http-hint">Use <code>{`{{${key}}}`}</code> in a request.
        {Object.hasOwn(variables, key) && " This replaces the existing session value."}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button className="button" type="button" onClick={onClose}>Cancel</button>
        <button className="button primary" disabled={!key}>Set variable</button>
      </div>
    </form>
  </CollectionDialog>;
}
