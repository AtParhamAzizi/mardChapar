import type { Json } from "../../services/http.ts";
import type { SessionEnvironment } from "./variableValues.ts";

function equalValue(left: Json, right: Json): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((entry, index) => equalValue(entry, right[index]));
  }
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) =>
    Object.hasOwn(right, key) && equalValue(left[key], right[key]));
}

export function compareEnvironments(left: SessionEnvironment, right: SessionEnvironment) {
  const leftOff = new Set(left.disabledVariables);
  const rightOff = new Set(right.disabledVariables);
  const names = [...new Set([...Object.keys(left.variables), ...Object.keys(right.variables)])].sort();
  return names.map((name) => {
    const inLeft = Object.hasOwn(left.variables, name);
    const inRight = Object.hasOwn(right.variables, name);
    const status = !inLeft ? "Only in comparison" : !inRight ? "Only in active" :
      leftOff.has(name) !== rightOff.has(name) ? "Availability differs" :
        equalValue(left.variables[name], right.variables[name]) ? "Same" : "Value differs";
    return { name, status };
  });
}
