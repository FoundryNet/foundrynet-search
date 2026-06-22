"use strict";
/** Web search — SearXNG (JSON, if configured) + DuckDuckGo HTML fallback. + Claude enrichment. */

const cheerio = require("cheerio");
const UA = "Mozilla/5.0 (compatible; foundrynet-search/1.0; +https://foundrynet.io)";
const SEARXNG = (process.env.SEARXNG_URL || "").replace(/\/$/, ""); // optional JSON instance

async function searxng(query, max) {
  if (!SEARXNG) return null;
  const u = `${SEARXNG}/search?q=${encodeURIComponent(query)}&format=json`;
  const r = await fetch(u, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  if (!j || !Array.isArray(j.results)) return null;
  return j.results.slice(0, max).map((x) => ({ title: x.title, url: x.url, snippet: x.content || "" }));
}

async function duckduckgo(query, max) {
  const u = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const r = await fetch(u, { headers: { "User-Agent": UA, Accept: "text/html" }, redirect: "follow" });
  if (!r.ok) throw Object.assign(new Error(`ddg ${r.status}`), { code: "upstream" });
  const $ = cheerio.load(await r.text());
  const out = [];
  $(".result").each((_, el) => {
    if (out.length >= max) return;
    const a = $(el).find("a.result__a").first();
    let href = a.attr("href") || "";
    const m = href.match(/[?&]uddg=([^&]+)/);
    if (m) { try { href = decodeURIComponent(m[1]); } catch { /* keep */ } }
    const title = a.text().trim();
    const snippet = $(el).find(".result__snippet").first().text().trim();
    if (title && href) out.push({ title, url: href, snippet });
  });
  return out;
}

async function searchWeb({ query, max_results }) {
  if (!query || typeof query !== "string") throw Object.assign(new Error("query (string) required"), { code: "bad_request" });
  const max = Math.min(Math.max(parseInt(max_results || 8, 10) || 8, 1), 20);
  let results = null;
  try { results = await searxng(query, max); } catch { /* fall through */ }
  let backend = "searxng";
  if (!results || !results.length) { results = await duckduckgo(query, max); backend = "duckduckgo"; }
  return { query, backend, count: results.length, results };
}

// minimal Anthropic call (fetch-based)
async function claudeSummarize(query, results) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const ctx = results.slice(0, 6).map((r, i) => `[${i + 1}] ${r.title}\n${r.url}\n${r.snippet}`).join("\n\n");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: process.env.SEARCH_MODEL || "claude-haiku-4-5", max_tokens: 600,
      system: "Summarize web search results into a concise, factual answer to the user's query. Cite sources as [n]. Do not invent facts beyond the snippets.",
      messages: [{ role: "user", content: `Query: ${query}\n\nResults:\n${ctx}\n\nWrite a concise sourced summary.` }] }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return null;
  return (j.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
}

async function search(args) { return searchWeb(args); }

async function searchEnriched(args) {
  const base = await searchWeb(args);
  const summary = await claudeSummarize(base.query, base.results);
  return { ...base, summary: summary || "(summary unavailable)" };
}

module.exports = { search, searchEnriched };
