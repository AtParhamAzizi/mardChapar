import type { Variables } from "../../services/http";

const encoder = new TextEncoder();

export function setTextVariable(variables: Variables, name: string, value: string): Variables {
  const key = name.trim();
  if (!key || encoder.encode(key).length > 128 || /[{}\p{Cc}]/u.test(key)) {
    throw new Error("Use a variable name of 1 to 128 bytes without braces or control characters.");
  }
  const next = { ...variables, [key]: value };
  if (Object.keys(next).length > 128 || encoder.encode(JSON.stringify(next)).length > 65536) {
    throw new Error("Keep variables within 128 entries and 64 KiB total.");
  }
  return next;
}
