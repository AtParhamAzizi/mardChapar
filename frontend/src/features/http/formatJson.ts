export function formatJson(text: string): string {
  JSON.parse(text);
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:]+/g) ?? [];
  const output: string[] = [];
  let depth = 0;
  let length = 0;
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    const next = tokens[index + 1];
    let formatted = token;
    if ((token === "{" && next === "}") || (token === "[" && next === "]")) {
      formatted += next;
      index++;
    } else if (token === "{" || token === "[") {
      depth++;
      formatted += "\n" + "  ".repeat(depth);
    } else if (token === "}" || token === "]") {
      depth--;
      formatted = "\n" + "  ".repeat(depth) + token;
    } else if (token === ",") {
      formatted = ",\n" + "  ".repeat(depth);
    } else if (token === ":") {
      formatted = ": ";
    }
    length += formatted.length;
    if (length > 512 * 1024) throw new Error("Formatted JSON would exceed 512 KiB.");
    output.push(formatted);
  }
  return output.join("");
}
