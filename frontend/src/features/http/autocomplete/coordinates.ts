export function editorGeometry(input: HTMLTextAreaElement) {
  const css = getComputedStyle(input);
  const box = input.getBoundingClientRect();
  const padX = parseFloat(css.paddingLeft);
  const padY = parseFloat(css.paddingTop);
  const lineHeight = parseFloat(css.lineHeight);
  const canvas = document.createElement("canvas").getContext("2d");
  if (canvas) canvas.font = css.font;
  const columnWidth = canvas?.measureText("M").width || parseFloat(css.fontSize) * 0.6;
  const tabSize = Number(css.tabSize) || 2;
  const wrapLimit = input.wrap === "off" ? Infinity : Math.max(1, Math.floor(
    (input.clientWidth - padX - parseFloat(css.paddingRight)) / columnWidth,
  ));
  const visualLines = () => {
    const lines: { text: string; start: number }[] = [];
    let offset = 0;
    for (const line of input.value.split("\n")) {
      let start = 0;
      let column = 0;
      let index = 0;
      for (const char of line) {
        let width = char === "\t" ? tabSize - column % tabSize : 1;
        if (column > 0 && column + width > wrapLimit) {
          lines.push({ text: line.slice(start, index), start: offset + start });
          start = index;
          column = 0;
          width = char === "\t" ? tabSize : 1;
        }
        column += width;
        index += char.length;
      }
      lines.push({ text: line.slice(start), start: offset + start });
      offset += line.length + 1;
    }
    return lines;
  };
  const columns = (text: string) => {
    let count = 0;
    for (const char of text) count += char === "\t" ? tabSize - count % tabSize : 1;
    return count;
  };
  return {
    anchor(position: number) {
      const lines = Number.isFinite(wrapLimit) ? visualLines() : undefined;
      let line: number | undefined;
      if (lines) {
        line = 0;
        while (line + 1 < lines.length && lines[line + 1].start <= position) line++;
      }
      const preceding = line === undefined ? input.value.slice(0, position).split("\n") : undefined;
      const row = line !== undefined && line >= 0 ? lines?.[line] : undefined;
      const inset = 4;
      const left = padX + columns(row ? row.text.slice(0, position - row.start) : preceding?.at(-1) ?? "") * columnWidth - input.scrollLeft;
      const top = padY + (line ?? (preceding?.length ?? 1) - 1) * lineHeight - input.scrollTop;
      if (top + lineHeight < 0 || top >= input.clientHeight) return;
      const below = input.clientHeight - top - lineHeight - 2 * inset;
      const above = top - inset;
      const flip = below < 122 && above > below;
      return {
        left: Math.max(inset, Math.min(left, input.clientWidth - 368)),
        ...(flip ? { bottom: input.clientHeight - top + 2 } : { top: Math.max(inset, top + lineHeight + 2) }),
        maxHeight: Math.min(210, Math.max(20, flip ? above : below)),
      };
    },
    position(clientX: number, clientY: number) {
      const line = Math.floor((clientY - box.top - padY + input.scrollTop) / lineHeight);
      const column = (clientX - box.left - padX + input.scrollLeft) / columnWidth;
      if (line < 0 || column < 0) return;
      const wrapped = Number.isFinite(wrapLimit) ? visualLines()[line] : undefined;
      const lines = Number.isFinite(wrapLimit) ? undefined : input.value.split("\n");
      const text = wrapped?.text ?? lines?.[line];
      if (text === undefined || column >= columns(text)) return;
      let offset = wrapped?.start ?? 0;
      let count = 0;
      for (const char of text) {
        count += char === "\t" ? tabSize - count % tabSize : 1;
        if (count > column) break;
        offset += char.length;
      }
      if (lines) for (let index = 0; index < line; index++) offset += lines[index].length + 1;
      return offset;
    },
  };
}
