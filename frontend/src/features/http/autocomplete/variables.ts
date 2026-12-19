import type { Json, Variables } from "../../../services/http.ts";
import { dynamicVariables, variableScope } from "../requestVariables.ts";
import type { Suggestion } from "./protocol.ts";

export type VariableIndex = { name: string; key: string; source: string; type: string }[];

function valueType(value: Json) {
  return value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
}

export function indexVariables(session: Variables, environment: Variables = {}): VariableIndex {
  const names = new Set([...dynamicVariables.keys(), ...Object.keys(environment), ...Object.keys(session)]);
  return [...names].flatMap((name) => {
    if (!name.trim() || name !== name.trim() || /[{}\r\n]/.test(name)) return [];
    const { source, value } = variableScope(name, session, environment);
    return [{ name, key: name.toLowerCase(), type: value === undefined ? dynamicVariables.get(name) ?? "unknown" : valueType(value), source }];
  }).sort((left, right) => left.name.localeCompare(right.name));
}

export function templateCompletions(code: string, position: number, variables: VariableIndex): Suggestion[] | undefined {
  const before = code.slice(0, position);
  const match = /\{\{([^{}\r\n]*)$/.exec(before);
  if (!match) return;
  const prefix = match[1].trimStart().toLowerCase();
  const trailing = code.slice(position);
  const closing = /^[^{}\r\n"'\x60]*\}\}/.exec(trailing);
  const end = position + (closing?.[0].length ?? /^[\p{L}\p{N}_$.-]*/u.exec(trailing)![0].length);
  const items: Suggestion[] = [];
  for (const variable of variables) {
    if (!variable.key.startsWith(prefix)) continue;
    items.push({ name: variable.name, kind: "variable", source: variable.source,
      signature: variable.type, description: "Request template variable",
      start: match.index, end, text: "{{" + variable.name + "}}" });
    if (items.length === 75) break;
  }
  return items;
}
