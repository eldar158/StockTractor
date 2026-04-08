const express = require("express");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const REQUEST_TIMEOUT_MS = 8000;
const ENABLE_DEBUG_ENDPOINT = process.env.ENABLE_DEBUG_ENDPOINT === "1";
const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS) || 60_000;
const RATE_LIMIT_MAX_REQUESTS = Number(process.env.RATE_LIMIT_MAX_REQUESTS) || 120;

const CHART_TTL_MS = {
  "1h": 60_000,
  default: 10 * 60_000
};
const SEARCH_TTL_MS = 30 * 60_000;
const CACHE_CLEANUP_INTERVAL_MS = 60_000;

const cache = new Map();
const inFlight = new Map();
const rateLimitStore = new Map();
let lastCacheCleanupAt = 0;

function cacheKey(prefix, params) {
  return `${prefix}:${JSON.stringify(params)}`;
}

function getFromCache(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function setCache(key, value, ttlMs) {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function cleanExpiredCache() {
  const now = Date.now();
  let removed = 0;
  for (const [key, payload] of cache.entries()) {
    if (now > payload.expiresAt) {
      cache.delete(key);
      removed += 1;
    }
  }
  return removed;
}

function maybeCleanExpiredCache() {
  const now = Date.now();
  if (now - lastCacheCleanupAt < CACHE_CLEANUP_INTERVAL_MS) return 0;
  const removed = cleanExpiredCache();
  lastCacheCleanupAt = now;
  return removed;
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket?.remoteAddress || "unknown";
}

function rateLimitApi(req, res, next) {
  const ip = getClientIp(req);
  const now = Date.now();
  const record = rateLimitStore.get(ip);
  if (!record || now >= record.resetAt) {
    rateLimitStore.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    next();
    return;
  }
  record.count += 1;
  rateLimitStore.set(ip, record);
  if (record.count > RATE_LIMIT_MAX_REQUESTS) {
    const retryAfterSec = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
    res.setHeader("Retry-After", String(retryAfterSec));
    res.status(429).json({ error: "Rate limit exceeded. Please retry shortly." });
    return;
  }
  next();
}

app.use("/api/search", rateLimitApi);
app.use("/api/chart", rateLimitApi);

if (ENABLE_DEBUG_ENDPOINT) {
  app.get("/api/debug/cache", (req, res) => {
    const type = String(req.query.type || "all").toLowerCase();
    const now = Date.now();
    const entries = [];
    for (const [key, payload] of cache.entries()) {
      const prefix = key.split(":")[0];
      if (type !== "all" && prefix !== type) continue;
      let parsedParams = null;
      try {
        const jsonPart = key.slice(prefix.length + 1);
        parsedParams = JSON.parse(jsonPart);
      } catch {
        parsedParams = null;
      }
      entries.push({
        key,
        type: prefix,
        params: parsedParams,
        expiresInMs: Math.max(0, payload.expiresAt - now),
        isExpired: now > payload.expiresAt,
        itemCount:
          prefix === "search"
            ? (Array.isArray(payload.value?.quotes) ? payload.value.quotes.length : 0)
            : (Array.isArray(payload.value?.chart?.result?.[0]?.timestamp)
                ? payload.value.chart.result[0].timestamp.length
                : null)
      });
    }
    entries.sort((a, b) => a.expiresInMs - b.expiresInMs);
    res.json({
      nowIso: new Date(now).toISOString(),
      totalEntries: entries.length,
      filterType: type,
      entries
    });
  });
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "stockTracktor/1.0" }
    });
    if (!res.ok) throw new Error(`Upstream HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

function normalizeSearchResult(item) {
  const symbol = typeof item?.symbol === "string" ? item.symbol.trim() : "";
  if (!symbol) return null;
  return {
    symbol,
    name: item.shortname || item.longname || "",
    quoteType: item.quoteType || "",
    volume: Number.isFinite(Number(item.regularMarketVolume)) ? Number(item.regularMarketVolume) : null
  };
}

function isOptionContractSymbol(symbol) {
  return /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(String(symbol || "").toUpperCase());
}

app.get("/api/search", async (req, res) => {
  maybeCleanExpiredCache();
  const query = String(req.query.q || "").trim();
  const limit = Math.min(32, Math.max(1, Number(req.query.limit) || 8));
  if (!query) {
    res.json({ quotes: [] });
    return;
  }

  const key = cacheKey("search", { query: query.toUpperCase(), limit });
  const cached = getFromCache(key);
  if (cached) {
    res.json(cached);
    return;
  }

  if (inFlight.has(key)) {
    try {
      const shared = await inFlight.get(key);
      res.json(shared);
    } catch (err) {
      res.status(502).json({ error: err.message || "Search failed" });
    }
    return;
  }

  const task = (async () => {
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=24&newsCount=0`;
    const json = await fetchJson(url);
    const quotes = (Array.isArray(json?.quotes) ? json.quotes : [])
      .map(normalizeSearchResult)
      .filter(Boolean)
      .filter((item) => item.quoteType !== "OPTION" && !isOptionContractSymbol(item.symbol))
      .slice(0, limit);
    const payload = { quotes };
    setCache(key, payload, SEARCH_TTL_MS);
    return payload;
  })();

  inFlight.set(key, task);
  try {
    const payload = await task;
    res.json(payload);
  } catch (err) {
    res.status(502).json({ error: err.message || "Search failed" });
  } finally {
    inFlight.delete(key);
  }
});

app.get("/api/chart", async (req, res) => {
  const symbol = String(req.query.symbol || "").trim().toUpperCase();
  const range = String(req.query.range || "1d").trim();
  const interval = String(req.query.interval || "5m").trim();
  const rangeKey = String(req.query.rangeKey || "").trim().toLowerCase();
  if (!symbol) {
    res.status(400).json({ error: "Missing symbol" });
    return;
  }

  const key = cacheKey("chart", { symbol, range, interval });
  const cached = getFromCache(key);
  if (cached) {
    res.json(cached);
    return;
  }

  if (inFlight.has(key)) {
    try {
      const shared = await inFlight.get(key);
      res.json(shared);
    } catch (err) {
      res.status(502).json({ error: err.message || "Chart failed" });
    }
    return;
  }

  const task = (async () => {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`;
    const json = await fetchJson(url);
    const ttlMs = CHART_TTL_MS[rangeKey] || CHART_TTL_MS.default;
    setCache(key, json, ttlMs);
    return json;
  })();

  inFlight.set(key, task);
  try {
    const payload = await task;
    res.json(payload);
  } catch (err) {
    res.status(502).json({ error: err.message || "Chart failed" });
  } finally {
    inFlight.delete(key);
  }
});

app.use(express.static(path.resolve(__dirname)));

// Cleanup once at startup; next cleanups are triggered by /api/search at most once per minute.
cleanExpiredCache();
lastCacheCleanupAt = Date.now();

app.listen(PORT, () => {
  console.log(`stockTracktor running at http://localhost:${PORT}`);
});
