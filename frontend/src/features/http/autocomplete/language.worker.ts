import libraries from "virtual:script-libraries";
import httpTypes from "../../../services/http.ts?raw";
import { createScriptLanguage } from "./language";
import type { LanguageQuery, LanguageResult } from "./protocol";

const query = createScriptLanguage(libraries, httpTypes);
self.onmessage = ({ data }: MessageEvent<{ id: number; query: LanguageQuery }>) => {
  let result: LanguageResult;
  try { result = query(data.query); } catch { result = { items: [] }; }
  self.postMessage({ id: data.id, result });
};
