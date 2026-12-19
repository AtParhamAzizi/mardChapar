import ts from "typescript";
import type { Detail, LanguageQuery, LanguageResult, Stage, Suggestion } from "./protocol.ts";
import { runtimeDeclarations } from "./runtime.ts";

const script = "/script.js";
const runtime = "/runtime.d.ts";
const options: ts.CompilerOptions = {
  allowJs: true, strict: true, target: ts.ScriptTarget.ES2023, lib: ["lib.es2023.d.ts"],
};
const displays = ts.displayPartsToString;
const formatting: ts.FormatCodeSettings = {
  indentSize: 2, tabSize: 2, convertTabsToSpaces: true, newLineCharacter: "\n", indentStyle: ts.IndentStyle.Smart,
  insertSpaceAfterCommaDelimiter: true, insertSpaceAfterSemicolonInForStatements: true,
  insertSpaceBeforeAndAfterBinaryOperators: true, insertSpaceAfterKeywordsInControlFlowStatements: true,
  insertSpaceAfterOpeningAndBeforeClosingNonemptyBraces: true,
};

export function createScriptLanguage(libraries: Record<string, string>, httpTypes: string) {
  let stage: Stage = "body";
  let code = "";
  let scriptVersion = 0;
  let runtimeVersion = 0;
  let scriptSnapshot = ts.ScriptSnapshot.fromString(code);
  let runtimeSnapshot = ts.ScriptSnapshot.fromString("");
  const files = Object.fromEntries(Object.entries({ ...libraries, "/http.ts": httpTypes })
    .map(([file, contents]) => [file, ts.ScriptSnapshot.fromString(contents)]));
  const snapshot = (file: string) => file === script ? scriptSnapshot : file === runtime ? runtimeSnapshot : files[file];
  const service = ts.createLanguageService({
    getCompilationSettings: () => options,
    getDefaultLibFileName: () => "/lib.es2023.d.ts",
    getCurrentDirectory: () => "/",
    getScriptFileNames: () => [script, runtime],
    getScriptVersion: (file) => String(file === script ? scriptVersion : file === runtime ? runtimeVersion : 0),
    getScriptSnapshot: snapshot,
    fileExists: (file) => !!snapshot(file),
    readFile: (file) => { const contents = snapshot(file); return contents?.getText(0, contents.getLength()); },
  });

  return (query: LanguageQuery): LanguageResult => {
    if (query.stage !== stage) {
      stage = query.stage;
      runtimeVersion++;
      runtimeSnapshot = ts.ScriptSnapshot.fromString(runtimeDeclarations(stage));
    }
    if (query.code !== code) {
      code = query.code;
      scriptVersion++;
      scriptSnapshot = ts.ScriptSnapshot.fromString(code);
    }
    const position = query.position;
    if (query.action === "syntax") {
      const spans = service.getSyntacticClassifications(script, { start: 0, length: code.length });
      const issues = service.getSyntacticDiagnostics(script).slice(0, 25).map(({ start, length, messageText }) => ({
        start: start ?? 0, length: length ?? 0, message: ts.flattenDiagnosticMessageText(messageText, "\n"),
      }));
      return { items: [], syntax: spans.length > 3000 ? undefined : spans.map(({ textSpan, classificationType }) => ({
        ...textSpan, kind: classificationType,
      })), issues };
    }
    if (query.action === "format" || query.action === "comment") {
      if (query.action === "format" && service.getSyntacticDiagnostics(script).length) return { items: [] };
      const changes = query.action === "format" ? service.getFormattingEditsForDocument(script, formatting)
        : service.toggleLineComment(script, { pos: position, end: query.end });
      return { items: [], changes: changes.map(({ span, newText }) => ({
        start: span.start, end: span.start + span.length, text: newText,
      })) };
    }
    if (query.action === "hover") {
      const info = service.getQuickInfoAtPosition(script, position);
      return { items: [], detail: info && { signature: displays(info.displayParts), description: displays(info.documentation) } };
    }
    const completions = service.getCompletionsAtPosition(script, position, { includeCompletionsForModuleExports: false });
    const entryDetail = (entry: ts.CompletionEntry): Detail | undefined => {
      const info = service.getCompletionEntryDetails(script, position, entry.name,
        undefined, entry.source, undefined, entry.data);
      return info && { signature: displays(info.displayParts), description: displays(info.documentation) };
    };
    if (query.action === "detail") {
      const entry = completions?.entries.find(({ name }) => name === query.name);
      return { items: [], detail: entry && entryDetail(entry) };
    }
    const argument = service.getSignatureHelpItems(script, position, undefined)?.items[0];
    const detail: Detail | undefined = argument && {
      signature: displays(argument.prefixDisplayParts) +
        argument.parameters.map((parameter) => displays(parameter.displayParts)).join(displays(argument.separatorDisplayParts)) +
        displays(argument.suffixDisplayParts),
      description: displays(argument.documentation),
    };
    const preceding = /[$\p{ID_Continue}]*$/u.exec(code.slice(0, position))![0];
    const following = /^[$\p{ID_Continue}]*/u.exec(code.slice(position))![0];
    const lower = preceding.toLowerCase();
    const entries = completions?.entries.filter((entry) => entry.kind !== "warning" &&
      entry.name !== "Intl" && !entry.name.startsWith("Mc") &&
      (!preceding || entry.name.toLowerCase().startsWith(lower)));
    const items: Suggestion[] = (entries ?? []).slice(0, 75).map((entry, index) => {
      const span = entry.replacementSpan ?? completions?.optionalReplacementSpan;
      return {
        name: entry.name, kind: entry.kind || "identifier",
        start: span?.start ?? position - preceding.length,
        end: span ? span.start + span.length : position + following.length,
        text: entry.insertText ?? entry.name,
        signature: "",
        description: "",
        ...(index === 0 ? entryDetail(entry) : undefined),
      };
    });
    return { items, detail };
  };
}
