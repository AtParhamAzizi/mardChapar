import type { Variables } from "../../services/http";

export type SessionEnvironment = { name: string; variables: Variables; disabledVariables?: string[] };

export function enabledEnvironmentValues(environment?: SessionEnvironment): Variables | undefined {
  if (!environment?.disabledVariables?.length) return environment?.variables;
  const enabled = { ...environment.variables };
  for (const key of environment.disabledVariables) delete enabled[key];
  return enabled;
}

const encoder = new TextEncoder();
const maxVariableBytes = 65536;

const validName = (name: string) => name.length > 0 && encoder.encode(name).length <= 128 && !/[{}\p{Cc}]/u.test(name);

export function setTextVariable(variables: Variables, name: string, value: string): Variables {
  const key = name.trim();
  if (!validName(key)) {
    throw new Error("Use a variable name of 1 to 128 bytes without braces or control characters.");
  }
  const next = { ...variables, [key]: value };
  if (Object.keys(next).length > 128 || encoder.encode(JSON.stringify(next)).length > maxVariableBytes) {
    throw new Error("Keep variables within 128 entries and 64 KiB total.");
  }
  return next;
}

export function environmentNameError(name: string, names: string[]) {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 80 || /\p{Cc}/u.test(trimmed)) {
    return "Enter an environment name of 1 to 80 characters without control characters.";
  }
  if (names.some((existing) => existing.toLowerCase() === trimmed.toLowerCase())) {
    return "An environment already uses this name.";
  }
  return "";
}

export function shareEnvironment(name: string, variables: Variables, selected: Iterable<string>): string {
  const entries = Array.from(selected).filter((key) => Object.hasOwn(variables, key))
    .map((key) => [key, variables[key]]);
  return JSON.stringify({ format: "mardchapar-environment-v1", name, variables: Object.fromEntries(entries) });
}

export function readSharedEnvironment(text: string): { name: string; variables: Variables } {
  if (encoder.encode(text).length > maxVariableBytes + 4096) throw new Error("The environment JSON is too large.");
  let input;
  try {
    input = JSON.parse(text, (_key, value) => {
      if (typeof value === "number" && !Number.isFinite(value)) throw new Error();
      return value;
    });
  } catch {
    throw new Error("Enter valid environment JSON.");
  }
  if (input?.format !== "mardchapar-environment-v1" || typeof input.name !== "string" ||
      !input.variables || typeof input.variables !== "object" || Array.isArray(input.variables)) {
    throw new Error("Paste JSON from mardChapar’s Share environment dialog.");
  }
  const names = Object.keys(input.variables);
  if (names.some((name) => name !== name.trim() || !validName(name))) {
    throw new Error("The environment contains an invalid variable name.");
  }
  if (names.length > 128 || encoder.encode(JSON.stringify(input.variables)).length > maxVariableBytes) {
    throw new Error("Keep variables within 128 entries and 64 KiB total.");
  }
  return { name: input.name, variables: input.variables };
}
