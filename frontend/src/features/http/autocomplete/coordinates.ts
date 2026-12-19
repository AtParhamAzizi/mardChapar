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
  const columns = (text: string) => {
    let count = 0;
    for (const char of text) count += char === "\t" ? tabSize - count % tabSize : 1;
    return count;
  };
  return {
    anchor(position: number) {
      const lines = input.value.slice(0, position).split("\n");
      const inset = 4;
      const left = padX + columns(lines.at(-1) ?? "") * columnWidth - input.scrollLeft;
      const top = padY + (lines.length - 1) * lineHeight - input.scrollTop;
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
      const lines = input.value.split("\n");
      if (line < 0 || line >= lines.length || column < 0 || column >= columns(lines[line])) return;
      let offset = 0;
      let count = 0;
      for (const char of lines[line]) {
        count += char === "\t" ? tabSize - count % tabSize : 1;
        if (count > column) break;
        offset += char.length;
      }
      for (let index = 0; index < line; index++) offset += lines[index].length + 1;
      return offset;
    },
  };
}
