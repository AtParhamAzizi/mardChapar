import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";
import { requestLanguage } from "./client";
import { editorGeometry } from "./coordinates";
import type { LanguageResult, Stage, Suggestion } from "./protocol";
import { templateCompletions } from "./variables";
import type { VariableIndex } from "./variables";
import { variableAt } from "../requestVariables";

type Overlay = LanguageResult & { position: number; code: string; hover?: boolean };

export function useIntelliSense(value: string, edit: (code: string) => void, stage?: Stage, variables?: VariableIndex) {
  const input = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const cancel = useRef<(() => void) | undefined>(undefined);
  const selection = useRef<number | undefined>(undefined);
  const activeTemplate = useRef(false);
  const hoverPosition = useRef<number | undefined>(undefined);
  const [overlay, show] = useState<Overlay>();
  const [selected, select] = useState(0);

  const stop = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    cancel.current?.();
    cancel.current = undefined;
  }, []);

  const dismiss = useCallback(() => {
    stop();
    activeTemplate.current = false;
    hoverPosition.current = undefined;
    show(undefined);
  }, [stop]);

  useEffect(() => stop, [stop]);
  useEffect(() => { dismiss(); }, [stage, dismiss]);

  const schedule = useCallback((code: string, position: number, manual = false) => {
    dismiss();
    const templates = variables && templateCompletions(code, position, variables);
    select(0);
    if (templates !== undefined) {
      activeTemplate.current = true;
      if (templates.length) show({ items: templates, position, code });
      return;
    }
    if (!stage || code.length > 65536 || (!manual && !/[.\p{ID_Continue}$,( ]$/u.test(code.slice(0, position)))) return;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      cancel.current = requestLanguage({ action: "complete", stage, code, position }, (result) => {
        cancel.current = undefined;
        const field = input.current;
        if (!field || field !== document.activeElement || field.value !== code ||
            field.selectionStart !== position || field.selectionEnd !== position) return;
        const items = manual || /[.\p{ID_Continue}$]$/u.test(code.slice(0, position)) ? result.items : [];
        if (items.length || result.detail) show({ ...result, items, position, code });
      });
    }, manual ? 0 : 65);
  }, [stage, variables, dismiss]);

  useEffect(() => {
    const field = input.current;
    if (activeTemplate.current && field && document.activeElement === field) {
      schedule(field.value, field.selectionStart);
    }
  }, [schedule]);

  useLayoutEffect(() => {
    if (selection.current === undefined) return;
    input.current?.setSelectionRange(selection.current, selection.current);
    selection.current = undefined;
  }, [value]);

  const current = overlay?.code === value ? overlay : undefined;
  const items = current?.items ?? [];
  const focused = items[selected];
  useEffect(() => {
    if (!stage || !current || !focused || focused.source || focused.signature || focused.description) return;
    return requestLanguage({ action: "detail", stage, code: current.code, position: current.position, name: focused.name },
      ({ detail }) => {
        if (!detail) return;
        show((previous) => previous === current
          ? { ...previous, items: previous.items.map((entry) => entry === focused ? { ...entry, ...detail } : entry) }
          : previous);
      });
  }, [stage, current, focused]);
  function accept(item: Suggestion) {
    const field = input.current;
    if (!field || !current || field.value !== current.code || field.selectionStart !== current.position ||
        field.selectionEnd !== current.position) return;
    const next = field.value.slice(0, item.start) + item.text + field.value.slice(item.end);
    if (field.maxLength >= 0 && next.length > field.maxLength) return;
    const caret = item.start + item.text.length;
    dismiss();
    if (next === field.value) field.setSelectionRange(caret, caret);
    else {
      selection.current = caret;
      edit(next);
    }
  }
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    const field = event.currentTarget;
    if ((event.ctrlKey || event.metaKey) && event.code === "Space" && (stage || variables)) {
      event.preventDefault();
      event.stopPropagation();
      if (field.selectionStart === field.selectionEnd) schedule(field.value, field.selectionStart, true);
      return;
    }
    if (event.key === "Escape" && (current || cancel.current || timer.current !== undefined)) {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }
    if (items.length && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        select((index) => (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        accept(items[selected]);
        return;
      }
    }
    if (event.key.startsWith("Arrow") || ["Home", "End", "PageUp", "PageDown"].includes(event.key)) dismiss();
  }
  function mouseMove(event: MouseEvent<HTMLTextAreaElement>) {
    if ((!stage && !variables) || value.length > 65536 || (current && !current.hover) || event.buttons ||
        ((timer.current !== undefined || cancel.current) && hoverPosition.current === undefined)) return;
    const field = event.currentTarget;
    const position = editorGeometry(field).position(event.clientX, event.clientY);
    if (position === hoverPosition.current) return;
    hoverPosition.current = position;
    stop();
    if (current?.hover) show(undefined);
    if (position === undefined) return;
    const code = field.value;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      const reference = variables && variableAt(code, position);
      if (reference) {
        const item = variables?.find(({ name }) => name === reference.name);
        const detail = { signature: reference.name, description: item
          ? `${item.source} · ${item.type} · ${item.source === "Dynamic" ? "Generated when sent" : "Value hidden"}`
          : "Unresolved in the current session and environment." };
        show({ items: [], detail, position, code, hover: true });
        return;
      }
      if (!stage) return;
      cancel.current = requestLanguage({ action: "hover", stage, code, position }, ({ detail }) => {
        cancel.current = undefined;
        if (detail && input.current?.value === code && hoverPosition.current === position) {
          show({ items: [], detail, position, code, hover: true });
        }
      });
    }, 360);
  }
  function mouseLeave() {
    if (hoverPosition.current === undefined) return;
    hoverPosition.current = undefined;
    stop();
    if (current?.hover) show(undefined);
  }
  return { input, current, items, selected, select, schedule, dismiss, accept, keyDown, mouseMove, mouseLeave };
}
