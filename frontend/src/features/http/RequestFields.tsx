import { Plus, Trash2 } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import type { Field, RequestHeader } from "../../services/http";
import { pastedFields } from "./fieldClipboard";

const headerNames = ["Accept", "Accept-Language", "Authorization", "Cache-Control", "Content-Type",
  "Cookie", "If-Match", "If-None-Match", "Idempotency-Key", "User-Agent", "X-API-Key", "X-Request-ID"];

type Props = {
  title: string;
  fields: RequestHeader[];
  onChange: (fields: RequestHeader[]) => void;
  disabled: boolean;
  hint?: ReactNode;
  headerControls?: boolean;
};

export function RequestFields({ title, fields, onChange, disabled, hint, headerControls }: Props) {
  const suggestionsId = useId();
  const [pasteStatus, setPasteStatus] = useState("");

  function edit(index: number, key: keyof Field, value: string) {
    onChange(fields.map((field, position) => position === index ? { ...field, [key]: value } : field));
  }

  return (
    <div className="http-fields" onPaste={(event) => {
      if (disabled || !(event.target instanceof HTMLInputElement) || event.target.type !== "text") return;
      const result = pastedFields(event.clipboardData.getData("text/plain"), 128 - fields.length);
      if (!result) return;
      event.preventDefault();
      if ("error" in result) setPasteStatus(result.error ?? "Could not paste the rows.");
      else {
        onChange([...fields, ...result.rows]);
        setPasteStatus(`Added ${result.rows.length} row${result.rows.length === 1 ? "" : "s"} from the clipboard.`);
      }
    }}>
      <p className="http-hint">{hint && <>{hint} </>}{title} accept <code>{"{{variable}}"}</code> templates.</p>
      {headerControls && <datalist id={suggestionsId}>
        {headerNames.map((name) => <option key={name} value={name} />)}
      </datalist>}
      {fields.length > 0 && <div aria-hidden="true" className={`http-field-row field-head${headerControls ? " http-header-row" : ""}`}>
        {headerControls && <span />}<span>Name</span><span>Value</span><span />
      </div>}
      {fields.map(({ name, value, disabled: omitted }, index) => (
        <div className={headerControls ? "http-field-row http-header-row" : "http-field-row"} key={index}>
          {headerControls && <input className="http-header-toggle" type="checkbox" checked={!omitted} disabled={disabled}
            aria-label={`Include header ${index + 1}${name.trim() ? `: ${name.trim()}` : ""}`} onChange={(event) => {
              const include = event.target.checked;
              onChange(fields.map((field, position) => position === index ? { ...field, disabled: !include } : field));
            }} />}
          <input className="http-input" aria-label={`${title} name ${index + 1}`} placeholder="Name" value={name}
            list={headerControls ? suggestionsId : undefined}
            onChange={(event) => edit(index, "name", event.target.value)} disabled={disabled} />
          <input className="http-input" aria-label={`${title} value ${index + 1}`} placeholder="Value" value={value}
            onChange={(event) => edit(index, "value", event.target.value)} disabled={disabled} />
          <button className="icon-button" type="button" aria-label={`Remove ${title.toLowerCase()} row ${index + 1}`}
            onClick={() => onChange(fields.filter((_, position) => position !== index))} disabled={disabled}><Trash2 size={16} /></button>
        </div>
      ))}
      <button className="button" type="button" onClick={() => onChange([...fields, { name: "", value: "" }])}
        disabled={disabled || fields.length >= 128}><Plus size={16} /> Add row</button>
      {fields.length > 0 && <p className="http-hint">{pasteStatus
        ? <span role="status">{pasteStatus}</span> : "Paste tab-separated name and value pairs to append rows."}</p>}
    </div>
  );
}
