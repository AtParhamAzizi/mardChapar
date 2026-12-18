import { useRef, useState } from "react";
import { curlSnippet, type HttpInput } from "../../services/http";
import { errorMessage } from "../../services/workspaces";

type Snapshot = Pick<HttpInput, "request" | "before" | "variables">;
type Result = { source: Snapshot; text: string } | { source: Snapshot; error: string };

export function CurlPreview({ request, before, variables, disabled }: Snapshot & { disabled: boolean }) {
  const [result, setResult] = useState<Result>();
  const [working, setWorking] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const output = useRef<HTMLTextAreaElement>(null);
  const source = result?.source;
  const current = source?.request === request && source.before === before && source.variables === variables
    ? result
    : undefined;

  async function generate() {
    const snapshot = { request, before, variables };
    setWorking(true);
    setResult(undefined);
    setCopyStatus("");
    try {
      const text = await curlSnippet({ ...snapshot, after: "" });
      setResult({ source: snapshot, text });
    } catch (error) {
      setResult({ source: snapshot, error: errorMessage(error) });
    } finally {
      setWorking(false);
    }
  }

  async function copy() {
    const element = output.current;
    if (!element) return;
    try {
      await navigator.clipboard.writeText(element.value);
      setCopyStatus("Copied cURL command.");
      return;
    } catch {
      element.focus();
      element.select();
      let copied = false;
      try { copied = document.execCommand("copy"); } catch { copied = false; }
      setCopyStatus(copied ? "Copied cURL command." : "Use your system shortcut to copy the selected command.");
    }
  }

  return (
    <div className="http-editor">
      <p className="http-hint">Generate a cURL command for a POSIX shell. The preview runs your pre-request script with a copy of session variables. It does not send the request.</p>
      <button className="button self-start" type="button" onClick={() => void generate()}
        disabled={working || disabled || !request.url.trim()}>
        {working ? "Generating…" : "Generate cURL"}
      </button>
      {current && "error" in current && <p role="alert" className="error">{current.error}</p>}
      {current && "text" in current && <>
        <p className="http-hint">The command includes resolved values. Review them for credentials before sharing.</p>
        {request.bodyMode === "binary" && <p className="http-hint">Set <code>MARDCHAPAR_TEST_FILE</code> to the file path in your shell before running this command.</p>}
        <textarea ref={output} className="http-input http-code" aria-label="cURL command"
          value={current.text} readOnly spellCheck={false} />
        <button className="button self-start" type="button" onClick={() => void copy()}>Copy cURL</button>
        <p role="status" className="http-hint">{copyStatus}</p>
      </>}
    </div>
  );
}
