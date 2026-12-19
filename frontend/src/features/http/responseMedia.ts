export function smallPng(preview: { body: string; binary: boolean; truncated: boolean; previewBytes: number }, contentType?: string) {
  if (!preview.binary || preview.truncated || contentType?.split(";")[0].trim().toLowerCase() !== "image/png" ||
      preview.previewBytes < 33 || preview.previewBytes > 4096 || preview.body.length > 12288) return;
  const tokens = preview.body.trim().split(/\s+/u);
  if (tokens.length !== preview.previewBytes || tokens.some((byte) => !/^[\da-f]{2}$/iu.test(byte))) return;
  const bytes = Uint8Array.from(tokens, (byte) => Number.parseInt(byte, 16));
  const signature = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82];
  if (!signature.every((byte, index) => bytes[index] === byte)) return;
  const view = new DataView(bytes.buffer);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (!width || !height || width > 2048 || height > 2048) return;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = view.getUint32(offset);
    const type = view.getUint32(offset + 4);
    offset += size + 12;
    if (offset > bytes.length || type === 0x6163544c) return;
    if (type === 0x49454e44 && size === 0 && offset === bytes.length) {
      return "data:image/png;base64," + btoa(String.fromCharCode(...bytes));
    }
  }
}

export function markupTokens(text: string) {
  const parts: { value: string; kind?: string }[] = [];
  if (text.length > 65536) return [{ value: text }];
  let offset = 0;
  for (const match of text.matchAll(/<!--[\s\S]*?-->|<\/?[a-zA-Z](?:"[^"]*"|'[^']*'|[^"'<>])*?>/gu)) {
    if (offset < match.index) parts.push({ value: text.slice(offset, match.index) });
    parts.push({ value: match[0], kind: match[0].startsWith("<!--") ? "literal" : "string" });
    offset = match.index + match[0].length;
    if (parts.length > 3000) return [{ value: text }];
  }
  if (offset < text.length) parts.push({ value: text.slice(offset) });
  return parts;
}
