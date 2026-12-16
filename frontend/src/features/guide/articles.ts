export const articles = [
  {
    title: "Create and switch workspaces",
    summary: "Keep API projects organized on one device.",
    steps: [
      "Choose New workspace from the overview or the sidebar.",
      "Enter a unique name. Your new workspace becomes active immediately.",
      "Use the toolbar selector or the workspace list to switch. The application remembers your last selection.",
    ],
    example: "Example: Create “Billing API” and “Local sandbox” to give each project a named workspace.",
  },
  {
    title: "Find your local data",
    summary: "See where workspaces and preferences are kept.",
    steps: [
      "Open Settings and find the path under Storage.",
      "mardChapar uses a SQLite database in your OS application data directory. Leave it in place while the app is open.",
    ],
    example: "Your workspace list and theme are available when you relaunch mardChapar.",
  },
  {
    title: "Navigate with the keyboard",
    summary: "Jump to guide search or create a workspace.",
    steps: [
      "Use Ctrl+K (Cmd+K on Mac) to open the offline guide search.",
      "Use Ctrl+Shift+N (Cmd+Shift+N on Mac) to create a workspace.",
      "Use Tab and Shift+Tab to move among controls. Press Escape to close a workspace dialog.",
    ],
    example: "Try searching for “SQLite” in this guide.",
  },
] as const;

export function searchArticles(query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return articles.filter(({ title, summary, steps, example }) => {
    const content = [title, summary, ...steps, example].join(" ").toLowerCase();
    return terms.every((term) => content.includes(term));
  });
}
