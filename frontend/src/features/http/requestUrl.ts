export function queryFromUrl(url: string) {
  const hash = url.indexOf("#");
  const question = url.indexOf("?");
  if (question < 1 || (hash >= 0 && hash < question)) return;
  const query = url.slice(question + 1, hash < 0 ? undefined : hash);
  if (!query || /\{\{|%(?![0-9a-f]{2})/i.test(query)) return;
  const fields = [...new URLSearchParams(query)].map(([name, value]) => ({ name, value }));
  if (!fields.length || fields.some(({ name }) => !name)) return;
  return { url: url.slice(0, question) + (hash < 0 ? "" : url.slice(hash)), fields };
}
