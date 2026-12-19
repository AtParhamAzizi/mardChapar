export function pastedFields(text: string, remaining: number) {
  if (!/[\t\n]/u.test(text)) return;
  if (text.length > 65536) return { error: "Paste up to 64 KiB at a time." };
  const lines = text.replace(/\r\n/gu, "\n").split("\n").filter((line) => line.trim());
  if (!lines.length || lines.some((line) => !line.includes("\t") || !line.split("\t", 1)[0].trim())) return;
  if (lines.length > remaining) return { error: "This paste would exceed the 128-row limit." };
  return { rows: lines.map((line) => {
    const separator = line.indexOf("\t");
    return { name: line.slice(0, separator), value: line.slice(separator + 1) };
  }) };
}
