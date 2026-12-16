import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { searchArticles } from "./articles";

export function OfflineGuide({ searchRequest }: { searchRequest: number }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const results = searchArticles(query);
  useEffect(() => {
    if (searchRequest) input.current?.focus();
  }, [searchRequest]);

  return (
    <section className="section">
      <div className="section-heading"><div><h1>Offline guide</h1><p>Browse help that ships with mardChapar.</p></div></div>
      <label className="search-field"><Search size={17} /><span className="sr-only">Search the guide</span>
        <input ref={input} type="search" placeholder="Search the guide…" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <p className="result-count" aria-live="polite">{results.length} {results.length === 1 ? "article" : "articles"}</p>
      <div className="guide-list">
        {results.map((article) => (
          <details key={article.title}>
            <summary><strong>{article.title}</strong><span>{article.summary}</span></summary>
            <ol>{article.steps.map((step) => <li key={step}>{step}</li>)}</ol>
            <p>{article.example}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
