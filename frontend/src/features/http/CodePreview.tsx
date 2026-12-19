import { useRef, useState } from "react";
import { codeSnippet, type HttpInput, type Snippet, type SnippetFormat } from "../../services/http";
import { errorMessage } from "../../services/workspaces";

type Draft = Pick<HttpInput, "request" | "before" | "variables" | "environmentVariables">;
type Snapshot = Draft & { format: SnippetFormat };
type Result = { source: Snapshot; snippet: Snippet } | { source: Snapshot; error: string };
const formats = { curl: "cURL", python: "Python", node: "Node.js" } as const;

export function CodePreview({ request, before, variables, environmentVariables, disabled }: Draft & { disabled: boolean }) {
  const [format, setFormat] = useState<SnippetFormat>("curl");
  const [result, setResult] = useState<Result>();
  const [working, setWorking] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const output = useRef<HTMLTextAreaElement>(null);
  const sendOnly = ["oauth1", "oauth2", "hawk", "awsSigV4", "edgeGrid", "atlassianAsap"].includes(request.authorization.kind);
  const source = result?.source;
  const current = source?.request === request && source.before === before && source.variables === variables &&
    source.environmentVariables === environmentVariables && source.format === format
    ? result
    : undefined;

  async function generate() {
    const snapshot = { request, before, variables, environmentVariables, format };
    setWorking(true);
    setResult(undefined);
    setCopyStatus("");
    try {
      const snippet = await codeSnippet({ request, before, variables, environmentVariables, after: "" }, format);
      setResult({ source: snapshot, snippet });
    } catch (error) {
      setResult({ source: snapshot, error: errorMessage(error) });
    } finally {
      setWorking(false);
    }
  }

  async function copy() {
    const element = output.current;
    if (!element) return;
    const copiedMessage = format === "curl" ? "Copied cURL command." : `Copied ${formats[format]} snippet.`;
    try {
      await navigator.clipboard.writeText(element.value);
      setCopyStatus(copiedMessage);
      return;
    } catch {
      element.focus();
      element.select();
      let copied = false;
      try { copied = document.execCommand("copy"); } catch { copied = false; }
      setCopyStatus(copied ? copiedMessage : "Use your system shortcut to copy the selected code.");
    }
  }

  if (sendOnly) {
    return <div className="http-editor"><p className="http-hint">This authorization mode runs when you send the request. Code snippets are unavailable for these requests.</p></div>;
  }

  return (
    <div className="http-editor">
      <p className="http-hint">Generate code from the prepared request. The preview uses the same variables as Send and runs the pre-request script without changing them.</p>
      <label className="http-label">Snippet format
        <select className="http-input" value={format} disabled={working || disabled} onChange={(event) => {
          setFormat(event.target.value as SnippetFormat);
          setResult(undefined);
          setCopyStatus("");
        }}>
          {Object.entries(formats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {format !== "curl" && <p className="http-hint">Uses HTTP/1.1 and the {formats[format]} standard library.</p>}
      {request.authorization.kind === "digest" && <p className="http-hint">Digest Auth uses cURL. Set <code>MARDCHAPAR_DIGEST_USERNAME</code> and <code>MARDCHAPAR_DIGEST_PASSWORD</code> in your shell before running the command.</p>}
      <button className="button self-start" type="button" onClick={() => void generate()}
        disabled={working || disabled || !request.url.trim()}>
        {working ? "Generating…" : `Generate ${formats[format]}`}
      </button>
      {current && "error" in current && <p role="alert" className="error">{current.error}</p>}
      {current && "snippet" in current && <>
        <p className="http-hint">The snippet includes resolved values. Review them for credentials before sharing.</p>
        {current.snippet.needsTestFile && <p className="http-hint">Set <code>MARDCHAPAR_TEST_FILE</code> to the file path before running this snippet.</p>}
        <textarea ref={output} className="http-input http-code" aria-label={format === "curl" ? "cURL command" : `${formats[format]} snippet`}
          value={current.snippet.text} readOnly spellCheck={false} />
        <button className="button self-start" type="button" onClick={() => void copy()}>Copy {formats[format]}</button>
        <p role="status" className="http-hint">{copyStatus}</p>
      </>}
    </div>
  );
}
