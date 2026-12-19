export function moveTab<T extends { id: number }>(tabs: T[], id: number, target: number): T[] {
  const from = tabs.findIndex((tab) => tab.id === id);
  const to = tabs.findIndex((tab) => tab.id === target);
  if (from < 0 || to < 0 || from === to) return tabs;
  const next = tabs.slice();
  const [tab] = next.splice(from, 1);
  next.splice(to, 0, tab);
  return next;
}

export function draftTabLabel(url: string) {
  const route = url.trim().split(/[?#]/u, 1)[0];
  return route.replace(/^([a-z][a-z\d+.-]*:\/\/)[^/]*@/iu, "$1").slice(0, 280) || "Untitled request";
}
