export type Command = { id?: string; label: string; detail?: string; keywords?: string; shortcut?: string; run: () => void };

function termRank(term: string, candidate: string) {
  if (candidate === term) return 25;
  if (candidate.startsWith(term)) return 20;
  if (candidate.split(/[\s/]+/u).some((word) => word.startsWith(term))) return 15;
  if (candidate.includes(term)) return 10;
  if (term.length < 3) return 0;
  let offset = 0;
  for (const char of term) {
    offset = candidate.indexOf(char, offset);
    if (offset < 0) return 0;
    offset++;
  }
  return 2;
}

export function findCommands(commands: Command[], query: string, limit = 50, recent: readonly string[] = []) {
  const terms = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const seen = new Set<string>();
  return commands.flatMap((command) => {
    const key = command.id ?? command.label;
    if (seen.has(key)) return [];
    seen.add(key);
    const label = command.label.toLowerCase();
    const context = `${command.detail ?? ""} ${command.keywords ?? ""}`.toLowerCase();
    const used = terms.length ? -1 : recent.indexOf(key);
    let score = used < 0 ? 0 : recent.length - used;
    for (const term of terms) {
      const match = Math.max(termRank(term, label), termRank(term, context) / 2);
      if (!match) return [];
      score += match;
    }
    return [{ command, score }];
  }).sort((left, right) => right.score - left.score).slice(0, limit).map(({ command }) => command);
}

export function rememberCommand(recent: readonly string[], command: Command) {
  const identity = command.id ?? command.label;
  if (identity.length > 256 || /^(?:var|history|env|folder):/u.test(identity)) return recent;
  return [identity, ...recent.filter((key) => key !== identity)].slice(0, 8);
}
