"use strict";
/**
 * FoundryNet Search — x402-gated web search gateway.
 *   POST /v1/search           $0.005  structured web results (SearXNG/DuckDuckGo)
 *   POST /v1/search/enriched  $0.02   results + Claude summary
 * Also exposes both as MCP tools at /mcp.
 */
const express = require("express");
const { z } = require("zod");
const { x402, paymentRequired, PAY_TO, USDC_MINT, CAIP2, PUBLIC_URL } = require("./lib/x402");
const { mountMcp } = require("./lib/mcp");
const handlers = require("./lib/handlers");

const SERVICE = "foundrynet-search";
const app = express();
app.use(express.json({ limit: "1mb" }));

const ROUTES = {
  search: { price: 0.005, desc: "Web search → structured results (title, url, snippet)" },
  "search/enriched": { price: 0.02, desc: "Web search + Claude-generated sourced summary" },
};
const TOOL_SPECS = [
  { name: "search", price: 0.005, desc: ROUTES.search.desc,
    schema: { query: z.string().describe("search query"), max_results: z.number().optional(), api_key: z.string().optional() },
    fn: handlers.search },
  { name: "search_enriched", price: 0.02, desc: ROUTES["search/enriched"].desc,
    schema: { query: z.string().describe("search query"), max_results: z.number().optional(), api_key: z.string().optional() },
    fn: handlers.searchEnriched },
];
const KEYWORDS = ["web-search", "search", "serp", "search-api", "duckduckgo", "searxng", "research", "rag", "retrieval", "summarization"];

app.get("/health", (req, res) => res.json({ status: "ok", service: SERVICE, tiers: Object.keys(ROUTES) }));

function discoveryIndex() {
  return { x402Version: 2, name: "FoundryNet Search", description: "x402 web search gateway.",
    network: "FoundryNet Data Network", asset: USDC_MINT, chain: CAIP2, payTo: PAY_TO,
    resources: Object.entries(ROUTES).map(([r, m]) => ({ tool: r, url: `${PUBLIC_URL}/x402/${r}`,
      price_usdc: m.price, amount: String(Math.round(m.price * 1e6)), description: m.desc, method: "POST" })) };
}
app.get("/x402", (req, res) => res.set("Access-Control-Allow-Origin", "*").json(discoveryIndex()));
app.get("/.well-known/x402", (req, res) => res.set("Access-Control-Allow-Origin", "*").json(discoveryIndex()));
app.get(/^\/x402\/(search\/enriched|search)$/, (req, res) => {
  const r = req.params[0];
  if (!ROUTES[r]) return res.status(404).json({ error: "unknown_resource", available: Object.keys(ROUTES) });
  res.set("PAYMENT-REQUIRED", Buffer.from(JSON.stringify(paymentRequired(r, ROUTES[r].price, ROUTES[r].desc))).toString("base64"));
  res.set("WWW-Authenticate", 'x402 version="2"').set("Access-Control-Allow-Origin", "*");
  return res.status(402).json(paymentRequired(r, ROUTES[r].price, ROUTES[r].desc));
});

const mw = (name) => x402(name, ROUTES[name].price, ROUTES[name].desc);
app.post("/v1/search", mw("search"), async (req, res) => {
  try { res.json({ billing: req.billing, ...(await handlers.search(req.body || {})) }); }
  catch (e) { res.status(e.code === "bad_request" ? 400 : 502).json({ error: "search_error", detail: String(e.message || e).slice(0, 300) }); }
});
app.post("/v1/search/enriched", mw("search/enriched"), async (req, res) => {
  try { res.json({ billing: req.billing, ...(await handlers.searchEnriched(req.body || {})) }); }
  catch (e) { res.status(e.code === "bad_request" ? 400 : 502).json({ error: "search_error", detail: String(e.message || e).slice(0, 300) }); }
});

mountMcp(app, SERVICE, TOOL_SPECS);

const AGENT_CARD = { name: "FoundryNet Search", description: "x402 web search gateway (SearXNG/DuckDuckGo + Claude).",
  url: `${PUBLIC_URL}/mcp`, transport: ["streamable-http"], tools: TOOL_SPECS.map((t) => t.name),
  pricing: { model: "per-call", currency: "USDC", rates: { search: 0.005, search_enriched: 0.02 } },
  keywords: KEYWORDS, network: { name: "FoundryNet Data Network", homepage: "https://foundrynet.io" },
  provider: { name: "FoundryNet", url: "https://foundrynet.io" } };
const card = (req, res) => res.set("Access-Control-Allow-Origin", "*").set("Cache-Control", "public, max-age=300").json(AGENT_CARD);
app.get("/.well-known/mcp.json", card);
app.get("/agent-card.json", card);

app.listen(process.env.PORT || 3000, () => console.log(`${SERVICE} listening`));
module.exports = app;
