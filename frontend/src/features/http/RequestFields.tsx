import { Plus, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import type { Field } from "../../services/http";

type Props = {
  title: string;
  fields: Field[];
  onChange: (fields: Field[]) => void;
  disabled: boolean;
  hint?: ReactNode;
};

export function RequestFields({ title, fields, onChange, disabled, hint }: Props) {
  function edit(index: number, key: keyof Field, value: string) {
    onChange(fields.map((field, position) => position === index ? { ...field, [key]: value } : field));
  }

  return (
    <div className="http-fields">
      <p className="http-hint">{hint && <>{hint} </>}{title} accept <code>{"{{variable}}"}</code> templates.</p>
      {fields.map(({ name, value }, index) => (
        <div className="http-field-row" key={index}>
          <input className="http-input" aria-label={`${title} name ${index + 1}`} placeholder="Name" value={name}
            onChange={(event) => edit(index, "name", event.target.value)} disabled={disabled} />
          <input className="http-input" aria-label={`${title} value ${index + 1}`} placeholder="Value" value={value}
            onChange={(event) => edit(index, "value", event.target.value)} disabled={disabled} />
          <button className="icon-button" type="button" aria-label={`Remove ${title.toLowerCase()} row ${index + 1}`}
            onClick={() => onChange(fields.filter((_, position) => position !== index))} disabled={disabled}><Trash2 size={16} /></button>
        </div>
      ))}
      <button className="button" type="button" onClick={() => onChange([...fields, { name: "", value: "" }])}
        disabled={disabled || fields.length >= 128}><Plus size={16} /> Add row</button>
    </div>
  );
}
