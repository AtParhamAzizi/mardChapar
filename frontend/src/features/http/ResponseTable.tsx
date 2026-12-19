import { useMemo, useState } from "react";
import type { ResponsePreview } from "../../services/http";

const rowLimit = 100;
const columnLimit = 20;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cell(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
  return text.length > 500 ? text.slice(0, 500) + "…" : text;
}

export function ResponseTable({ response }: { response: ResponsePreview }) {
  const [selected, setSelected] = useState(0);
  const datasets = useMemo(() => {
    if (response.binary || response.truncated) return [];
    try {
      const data: unknown = JSON.parse(response.body);
      if (Array.isArray(data)) return [{ name: "Response array", values: data as unknown[] }];
      if (!record(data)) return [];
      const arrays = Object.entries(data).flatMap(([name, values]) =>
        Array.isArray(values) ? [{ name, values: values as unknown[] }] : []);
      return arrays.length ? arrays : [{ name: "Response object", values: [data] }];
    } catch {
      return [];
    }
  }, [response]);
  const dataset = datasets[selected] ?? datasets[0];
  if (!dataset) return <p className="http-hint">This view needs a complete JSON object or array.</p>;
  const rows = dataset.values.slice(0, rowLimit);
  const keys = new Set<string>();
  for (const row of rows) {
    if (record(row)) for (const key of Object.keys(row)) keys.add(key);
  }
  const hasValues = !keys.size || rows.some((row) => !record(row));
  const columns = [...keys].slice(0, columnLimit - Number(hasValues));
  return <>
    {datasets.length > 1 && <label className="http-label">Data to visualize
      <select className="http-input" value={datasets[selected] ? selected : 0}
        onChange={(event) => setSelected(Number(event.target.value))}>
        {datasets.map(({ name }, index) => <option key={name} value={index}>{name}</option>)}
      </select>
    </label>}
    {rows.length ? <>
      {(dataset.values.length > rowLimit || keys.size + Number(hasValues) > columnLimit) &&
        <p className="http-hint">Showing up to 100 rows and 20 columns.</p>}
      <div className="http-preview http-table-scroll" tabIndex={0}>
        <table className="http-table" aria-label="Response data table">
          <thead><tr>{columns.map((key) => <th scope="col" key={key}>{cell(key) || "(empty key)"}</th>)}
            {hasValues && <th scope="col">Value</th>}</tr></thead>
          <tbody>{rows.map((row, index) => <tr key={index}>
            {columns.map((key) => <td key={key}>{record(row) && Object.hasOwn(row, key) ? cell(row[key]) : ""}</td>)}
            {hasValues && <td>{!record(row) || !keys.size ? cell(row) : ""}</td>}
          </tr>)}</tbody>
        </table>
      </div>
    </> : <p className="http-hint">This array has no rows.</p>}
  </>;
}
