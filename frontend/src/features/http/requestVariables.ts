import type { Authorization, RequestDraft, Variables } from "../../services/http";

export const dynamicVariables = new Map([["$guid", "string"], ["$timestamp", "number"], ["$isoTimestamp", "string"]]);

export function variableScope(name: string, session: Variables, environment: Variables) {
  const inSession = Object.hasOwn(session, name);
  const inEnvironment = Object.hasOwn(environment, name);
  const source = inSession ? "Session" : inEnvironment ? "Active environment" : dynamicVariables.has(name) ? "Dynamic" : "Missing";
  const value = inSession ? session[name] : inEnvironment ? environment[name] : undefined;
  return { source, value, overrides: inSession && inEnvironment };
}

export function variableAt(text: string, position: number) {
  const start = text.lastIndexOf("{{", position);
  if (start === -1) return;
  const end = text.indexOf("}}", start + 2);
  if (end === -1 || position >= end + 2) return;
  const name = text.slice(start + 2, end).trim();
  if (name && !/[{}\r\n]/u.test(name)) return { start, end: end + 2, name };
}

function credentialNames(auth: Authorization): string[] {
  switch (auth.kind) {
    case "none": return [];
    case "basic":
    case "digest": return [auth.usernameVariable, auth.passwordVariable];
    case "bearer": return [auth.tokenVariable];
    case "apiKey": return [auth.valueVariable];
    case "hawk": return [auth.idVariable, auth.keyVariable];
    case "awsSigV4": return [auth.accessKeyVariable, auth.secretKeyVariable, auth.sessionTokenVariable];
    case "edgeGrid": return [auth.accessTokenVariable, auth.clientTokenVariable, auth.clientSecretVariable];
    case "atlassianAsap": return [auth.privateKeyVariable];
    case "oauth1": return [auth.consumerKeyVariable, auth.consumerSecretVariable, auth.tokenVariable, auth.tokenSecretVariable];
    case "oauth2": return [auth.clientIdVariable, auth.clientSecretVariable];
  }
}

export function inspectRequestVariables(request: RequestDraft, session: Variables, environment: Variables = {}) {
  const references = new Map<string, Set<string>>();
  function add(name: string, field: string) {
    if (!name) return;
    const locations = references.get(name) ?? new Set();
    locations.add(field);
    references.set(name, locations);
  }
  function scan(text: string, field: string) {
    for (const match of text.matchAll(/\{\{([\s\S]*?)\}\}/g)) add(match[1].trim(), field);
  }
  scan(request.url, "URL");
  for (const row of request.query) {
    scan(row.name, "Query");
    scan(row.value, "Query");
  }
  for (const row of request.path) scan(row.value, "Path");
  for (const row of request.headers) {
    if (row.disabled) continue;
    scan(row.name, "Headers");
    scan(row.value, "Headers");
  }
  if (request.bodyMode !== "none" && request.bodyMode !== "binary") scan(request.body, "Body");
  for (const name of credentialNames(request.authorization)) add(name.trim(), "Authorization");
  return Array.from(references, ([name, fields]) => {
    const { source, value, overrides } = variableScope(name, session, environment);
    const issue = fields.has("Authorization") && (value !== undefined ? typeof value !== "string" : name === "$timestamp")
      ? "Authorization needs text" : value === "" ? "Empty value" : "";
    return { name, fields: [...fields], source, issue, overrides };
  });
}
