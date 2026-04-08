const RANGE_CONFIG = [
  { key: "1h", label: "1H", range: "1d", interval: "5m", approxPoints: 12 },
  { key: "1d", label: "1D", range: "1d", interval: "5m" },
  { key: "5d", label: "5D", range: "5d", interval: "15m" },
  { key: "1mo", label: "1M", range: "1mo", interval: "1d" },
  { key: "6mo", label: "6M", range: "6mo", interval: "1d" },
  { key: "ytd", label: "YTD", range: "ytd", interval: "1d" },
  { key: "1y", label: "1Y", range: "1y", interval: "1d" }
];

const symbolsInput = document.getElementById("symbolsInput");
const autocompleteEl = document.getElementById("symbolAutocomplete");
const grid = document.getElementById("grid");
const template = document.getElementById("cardTemplate");
const themeToggle = document.getElementById("themeToggle");
const chartModeToggle = document.getElementById("chartModeToggle");
const cardState = new Map();
let debounceId = null;
let autocompleteDebounceId = null;
let lastParsedSymbols = [];
let autocompleteAbortController = null;
let autocompleteOptions = [];
let activeAutocompleteIndex = -1;
const SYMBOLS_COOKIE_NAME = "stockSymbols";
const SYMBOLS_COOKIE_DAYS = 365;
const CHART_MODE_STORAGE_KEY = "stockChartMode";
let activeChartMode = "candle";
let resizeDebounceId = null;
const CHART_ASPECT_RATIO = 11 / 28;

function getThemeColor(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("stockTheme", theme);
  const dark = theme === "dark";
  themeToggle.innerHTML = dark
    ? "🔆"
    : '<i class="fa-solid fa-moon" aria-hidden="true"></i>';
  themeToggle.title = dark ? "Switch to light mode" : "Switch to dark mode";
}

function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  cardState.forEach((state, symbol) => refreshCard(symbol, state.activeRange));
}

function applyChartMode(mode) {
  activeChartMode = mode === "graph" ? "graph" : "candle";
  localStorage.setItem(CHART_MODE_STORAGE_KEY, activeChartMode);
  const isGraph = activeChartMode === "graph";
  chartModeToggle.innerHTML = isGraph
    ? '<i class="fa-solid fa-chart-column" aria-hidden="true"></i>'
    : '<i class="fa-solid fa-chart-line" aria-hidden="true"></i>';
  chartModeToggle.title = isGraph ? "Switch to candlestick mode" : "Switch to graph mode";
  chartModeToggle.setAttribute("aria-label", chartModeToggle.title);
}

function toggleChartMode() {
  applyChartMode(activeChartMode === "candle" ? "graph" : "candle");
  cardState.forEach((state, symbol) => {
    if (state.chartData?.candles?.length) {
      drawChart(state.cardEl.querySelector(".chart"), state.chartData.candles, activeChartMode);
    } else {
      refreshCard(symbol, state.activeRange || "1d");
    }
  });
}

function parseSymbols(raw) {
  const set = new Set();
  for (const token of raw.split(",")) {
    const symbol = token.replace(/\s+/g, "").toUpperCase();
    if (symbol && /^[A-Z0-9.\-^=]{1,15}$/.test(symbol)) set.add(symbol);
  }
  return [...set];
}

function getCookie(name) {
  const parts = document.cookie ? document.cookie.split("; ") : [];
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx);
    if (key !== name) continue;
    return decodeURIComponent(part.slice(eqIdx + 1));
  }
  return "";
}

function setCookie(name, value, days) {
  const expires = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

function getCurrentTokenState() {
  const value = symbolsInput.value;
  const cursor = symbolsInput.selectionStart ?? value.length;
  const beforeCursor = value.slice(0, cursor);
  const tokenStart = beforeCursor.lastIndexOf(",") + 1;
  const tokenRaw = beforeCursor.slice(tokenStart);
  const query = tokenRaw.trim();
  return { query, tokenStart, cursor };
}

function hideAutocomplete() {
  autocompleteEl.hidden = true;
  autocompleteEl.textContent = "";
  autocompleteOptions = [];
  activeAutocompleteIndex = -1;
}

function renderAutocomplete(options) {
  autocompleteEl.textContent = "";
  autocompleteOptions = options;
  activeAutocompleteIndex = options.length ? 0 : -1;
  if (!options.length) {
    hideAutocomplete();
    return;
  }

  options.forEach((option, index) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "autocomplete-item";
    if (index === activeAutocompleteIndex) btn.classList.add("active");
    btn.dataset.index = String(index);
    btn.innerHTML = `<span class="autocomplete-symbol">${option.symbol}</span> <span class="autocomplete-name">${option.name || ""}</span>`;
    btn.addEventListener("mousedown", (event) => {
      event.preventDefault();
      applyAutocompleteOption(index);
    });
    li.appendChild(btn);
    autocompleteEl.appendChild(li);
  });

  autocompleteEl.hidden = false;
}

function updateActiveAutocompleteOption(nextIndex) {
  if (!autocompleteOptions.length) return;
  const bounded = (nextIndex + autocompleteOptions.length) % autocompleteOptions.length;
  activeAutocompleteIndex = bounded;
  autocompleteEl.querySelectorAll(".autocomplete-item").forEach((el, index) => {
    el.classList.toggle("active", index === bounded);
  });
}

function applyAutocompleteOption(index) {
  const option = autocompleteOptions[index];
  if (!option) return;
  const value = symbolsInput.value;
  const { tokenStart, cursor } = getCurrentTokenState();
  const afterCursor = value.slice(cursor);
  const nextCommaInTail = afterCursor.indexOf(",");
  const tokenEnd = nextCommaInTail === -1 ? value.length : cursor + nextCommaInTail;
  const beforeToken = value.slice(0, tokenStart);
  const afterToken = value.slice(tokenEnd);
  const symbolValue = option.symbol.toUpperCase();

  symbolsInput.value = `${beforeToken}${beforeToken && !beforeToken.endsWith(" ") ? " " : ""}${symbolValue}${afterToken.startsWith(",") ? "" : ", "}${afterToken}`.replace(/,\s*,/g, ",");
  symbolsInput.focus();
  hideAutocomplete();
  scheduleUpdate();
}

function normalizeSearchText(value) {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function buildAutocompleteQueries(query) {
  const trimmed = query.trim();
  const upper = trimmed.toUpperCase();
  const compact = upper.replace(/\s+/g, "");
  const withSplitDigits = upper.replace(/([A-Z]+)(\d+)/g, "$1 $2");
  const ampersandVariant = withSplitDigits.replace(/\bSNP\b/g, "S&P").replace(/\bSP\b/g, "S&P");
  const alphaNumSpaced = upper.replace(/[^A-Z0-9]+/g, " ").trim();
  const words = alphaNumSpaced ? alphaNumSpaced.split(/\s+/).filter(Boolean) : [];
  const trailingNumber = words.length && /^\d+$/.test(words[words.length - 1]) ? words[words.length - 1] : "";
  const baseWords = trailingNumber ? words.slice(0, -1) : words;
  const acronym = baseWords.map((w) => w[0]).join("");
  const acronymWithNumber = trailingNumber && acronym ? `${acronym}${trailingNumber}` : "";
  const acronymSpaced = trailingNumber && acronym ? `${acronym} ${trailingNumber}` : "";
  const wordsWithDashNumber = trailingNumber && baseWords.length ? `${baseWords.join(" ")}-${trailingNumber}` : "";
  const joinedWordsWithNumber = trailingNumber && baseWords.length ? `${baseWords.join("")}${trailingNumber}` : "";

  const queries = [
    trimmed,
    withSplitDigits,
    ampersandVariant,
    compact,
    alphaNumSpaced,
    wordsWithDashNumber,
    joinedWordsWithNumber,
    acronymWithNumber,
    acronymSpaced
  ];
  return [...new Set(queries.filter(Boolean))].slice(0, 10);
}

async function fetchYahooQuotes(query) {
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=16&newsCount=0`;
  const res = await fetch(url, { signal: autocompleteAbortController.signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return Array.isArray(json?.quotes) ? json.quotes : [];
}

function isOptionContractSymbol(symbol) {
  // OCC option symbol pattern, e.g. RKLB260402C00072000
  return /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(String(symbol || "").toUpperCase());
}

async function fetchAutocompleteOptions(query) {
  if (autocompleteAbortController) autocompleteAbortController.abort();
  autocompleteAbortController = new AbortController();
  const normalizedQuery = query.trim().toUpperCase();
  const normalizedCompactQuery = normalizeSearchText(query);
  const queries = buildAutocompleteQueries(query);
  const bySymbol = new Map();

  for (const q of queries) {
    const quotes = await fetchYahooQuotes(q);
    quotes
      .filter((item) => {
        const symbol = typeof item.symbol === "string" ? item.symbol.trim() : "";
        return Boolean(symbol);
      })
      .forEach((item) => {
        const symbol = item.symbol.trim();
        if (!bySymbol.has(symbol)) {
          bySymbol.set(symbol, { symbol, name: item.shortname || item.longname || "" });
        }
      });
    if (bySymbol.size >= 16) break;
  }

  const options = [...bySymbol.values()];

  if (!normalizedQuery) return options.slice(0, 8);

  const scored = options
    .map((option) => {
      const symbol = option.symbol.toUpperCase();
      const name = option.name.toUpperCase();
      const symbolCompact = normalizeSearchText(option.symbol);
      const nameCompact = normalizeSearchText(option.name);
      let score = 0;
      if (symbol.startsWith(normalizedQuery)) score += 4;
      else if (symbol.includes(normalizedQuery)) score += 2;
      if (name.startsWith(normalizedQuery)) score += 3;
      else if (name.includes(normalizedQuery)) score += 1;
      if (normalizedCompactQuery && symbolCompact.includes(normalizedCompactQuery)) score += 2;
      if (normalizedCompactQuery && nameCompact.includes(normalizedCompactQuery)) score += 3;
      return { option, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.option.symbol.localeCompare(b.option.symbol))
    .slice(0, 8)
    .map((entry) => entry.option);

  return scored.length ? scored : options.slice(0, 8);
}

function scheduleAutocompleteUpdate() {
  clearTimeout(autocompleteDebounceId);
  autocompleteDebounceId = setTimeout(async () => {
    const { query } = getCurrentTokenState();
    if (!query || query.length < 1) {
      hideAutocomplete();
      return;
    }
    try {
      const options = await fetchAutocompleteOptions(query);
      renderAutocomplete(options);
    } catch (err) {
      if (err?.name === "AbortError") return;
      hideAutocomplete();
    }
  }, 220);
}

function handleAutocompleteKeydown(event) {
  if (autocompleteEl.hidden || !autocompleteOptions.length) return;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    updateActiveAutocompleteOption(activeAutocompleteIndex + 1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    updateActiveAutocompleteOption(activeAutocompleteIndex - 1);
  } else if (event.key === "Enter" || event.key === "Tab") {
    event.preventDefault();
    applyAutocompleteOption(activeAutocompleteIndex);
  } else if (event.key === "Escape") {
    event.preventDefault();
    hideAutocomplete();
  }
}

function setInitialSymbols() {
  const fromHash = decodeURIComponent((location.hash || "").replace(/^#/, ""));
  const fromCookie = getCookie(SYMBOLS_COOKIE_NAME);

  const hashSymbols = parseSymbols(fromHash);
  if (hashSymbols.length) {
    symbolsInput.value = hashSymbols.join(", ");
    return hashSymbols;
  }

  const cookieSymbols = parseSymbols(fromCookie);
  if (cookieSymbols.length) {
    symbolsInput.value = cookieSymbols.join(", ");
    return cookieSymbols;
  }

  symbolsInput.value = "AAPL, MSFT, GOOGL";
  return parseSymbols(symbolsInput.value);
}

function getRangeConfig(key) {
  return RANGE_CONFIG.find((r) => r.key === key) || RANGE_CONFIG[1];
}

function chartUrl(symbol, rangeKey) {
  const cfg = getRangeConfig(rangeKey);
  return `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${cfg.range}&interval=${cfg.interval}`;
}

async function fetchChartData(symbol, rangeKey) {
  const cfg = getRangeConfig(rangeKey);
  const res = await fetch(chartUrl(symbol, rangeKey));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const result = json?.chart?.result?.[0];
  if (!result || json?.chart?.error) throw new Error("No result");

  const ts = result.timestamp || [];
  const q = result.indicators?.quote?.[0] || {};
  const candles = [];
  for (let i = 0; i < ts.length; i += 1) {
    const o = q.open?.[i];
    const h = q.high?.[i];
    const l = q.low?.[i];
    const c = q.close?.[i];
    if ([ts[i], o, h, l, c].every(Number.isFinite)) candles.push({ t: ts[i], o, h, l, c });
  }
  if (!candles.length) throw new Error("No chart points");

  let visible = candles;
  if (rangeKey === "1h" && cfg.approxPoints) visible = candles.slice(Math.max(0, candles.length - cfg.approxPoints));
  const first = visible[0].c;
  const last = visible[visible.length - 1].c;
  return {
    candles: visible,
    currency: result.meta?.currency || "",
    currentPrice: Number.isFinite(result.meta?.regularMarketPrice) ? result.meta.regularMarketPrice : last,
    delta: last - first,
    deltaPct: first ? ((last - first) / first) * 100 : 0
  };
}

function formatPrice(value, currency) {
  if (!Number.isFinite(value)) return "--";
  try {
    return new Intl.NumberFormat(undefined, {
      style: currency ? "currency" : "decimal",
      currency: currency || undefined,
      maximumFractionDigits: value >= 1000 ? 2 : 4
    }).format(value);
  } catch {
    return value.toFixed(2);
  }
}

function formatAxis(value) {
  if (!Number.isFinite(value)) return "--";
  if (Math.abs(value) >= 1000) return value.toFixed(0);
  if (Math.abs(value) >= 100) return value.toFixed(1);
  return value.toFixed(2);
}

function formatTime(ts, spanSeconds) {
  const dt = new Date(ts * 1000);
  return spanSeconds <= 60 * 60 * 24 * 5
    ? dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : dt.toLocaleDateString([], { month: "short", day: "numeric" });
}

function getChartLayout(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 560;
  const height = canvas.clientHeight || Math.round(width * CHART_ASPECT_RATIO);
  const padX = 8, padY = 12, axisLabelWidth = 52, xAxisHeight = 22;
  const innerW = width - padX * 2 - axisLabelWidth;
  const innerH = height - padY * 2 - xAxisHeight;
  const right = padX + innerW;
  const bottom = padY + innerH;
  return { dpr, width, height, padX, padY, innerW, innerH, right, bottom };
}

function drawChart(canvas, candles, mode = "candle") {
  const ctx = canvas.getContext("2d");
  const { dpr, width, height, padX, padY, innerW, innerH, right, bottom } = getChartLayout(canvas);
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!candles.length) return;

  const min = Math.min(...candles.map((c) => c.l));
  const max = Math.max(...candles.map((c) => c.h));
  const span = max - min || 1;
  const stepX = innerW / Math.max(candles.length, 1);
  const gridColor = getThemeColor("--chart-grid", "rgba(100,116,139,0.28)");
  const chartBg = getThemeColor("--chart-bg", "#f4f6fb");
  const muted = getThemeColor("--muted", "#64748b");

  ctx.fillStyle = chartBg;
  ctx.fillRect(0, 0, width, height);
  ctx.font = "11px Segoe UI, sans-serif";
  for (let i = 0; i < 4; i += 1) {
    const ratio = i / 3;
    const y = padY + ratio * innerH;
    const val = max - ratio * span;
    ctx.strokeStyle = gridColor;
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.fillStyle = muted;
    ctx.fillText(formatAxis(val), right + 6, y + 3);
  }

  const y = (v) => padY + (1 - (v - min) / span) * innerH;
  if (mode === "graph") {
    const lineColor = getThemeColor("--accent", "#b7791f");
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    candles.forEach((c, i) => {
      const x = padX + i * stepX + stepX * 0.5;
      if (i === 0) ctx.moveTo(x, y(c.c));
      else ctx.lineTo(x, y(c.c));
    });
    ctx.stroke();
  } else {
    const bodyW = Math.max(2, Math.min(10, stepX * 0.65));
    candles.forEach((c, i) => {
      const x = padX + i * stepX + stepX * 0.5;
      const up = c.c >= c.o;
      const color = up ? "#22c55e" : "#ef4444";
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, y(c.h));
      ctx.lineTo(x, y(c.l));
      ctx.stroke();
      const top = Math.min(y(c.o), y(c.c));
      const h = Math.max(1, Math.abs(y(c.c) - y(c.o)));
      ctx.fillStyle = color;
      ctx.fillRect(x - bodyW / 2, top, bodyW, h);
    });
  }

  const start = candles[0].t;
  const end = candles[candles.length - 1].t;
  const spanSeconds = Math.max(1, end - start);
  ctx.font = "10px Segoe UI, sans-serif";
  ctx.fillStyle = muted;
  ctx.textAlign = "center";
  for (let i = 0; i < 3; i += 1) {
    const ratio = i / 2;
    const x = padX + ratio * innerW;
    ctx.fillText(formatTime(Math.round(start + ratio * spanSeconds), spanSeconds), x, bottom + 16);
  }
}

function setStatus(el, text, kind = "") {
  el.classList.remove("pos", "neg");
  if (kind) el.classList.add(kind);
  el.textContent = text;
}

function redrawAllCharts() {
  cardState.forEach((state) => {
    if (!state?.chartData?.candles?.length) return;
    const canvas = state.cardEl.querySelector(".chart");
    if (!canvas) return;
    drawChart(canvas, state.chartData.candles, activeChartMode);
  });
}

function setActiveRange(cardEl, rangeKey) {
  cardEl.querySelectorAll(".range-btn").forEach((btn) => btn.classList.toggle("active", btn.dataset.range === rangeKey));
}

function setSymbolTitle(cardEl, symbol, notFound) {
  cardEl.querySelector(".symbol").innerHTML = notFound
    ? `${symbol} - <span class="symbol-not-found">cannot be found</span>`
    : symbol;
}

function setupChartHover(symbol, cardEl) {
  const canvas = cardEl.querySelector(".chart");
  const tooltip = cardEl.querySelector(".chart-tooltip");
  canvas.addEventListener("mousemove", (event) => {
    const state = cardState.get(symbol);
    const data = state?.chartData;
    if (!data?.candles?.length) return;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const width = canvas.clientWidth || 560;
    const height = canvas.clientHeight || Math.round(width * CHART_ASPECT_RATIO);
    const padX = 8, padY = 12, axisLabelWidth = 52, xAxisHeight = 22;
    const innerW = width - padX * 2 - axisLabelWidth;
    const innerH = height - padY * 2 - xAxisHeight;
    const right = padX + innerW;
    const bottom = padY + innerH;
    const y = event.clientY - rect.top;
    if (x < padX || x > right || y < padY || y > bottom) { tooltip.hidden = true; return; }
    const stepX = innerW / Math.max(data.candles.length, 1);
    const idx = Math.max(0, Math.min(data.candles.length - 1, Math.round((x - padX - stepX * 0.5) / stepX)));
    const candle = data.candles[idx];
    const spanSeconds = Math.max(1, data.candles[data.candles.length - 1].t - data.candles[0].t);
    tooltip.textContent = `${formatTime(candle.t, spanSeconds)} - ${formatPrice(candle.c, data.currency)}`;
    const cardRect = cardEl.getBoundingClientRect();
    const canvasOffsetLeft = rect.left - cardRect.left;
    const canvasOffsetTop = rect.top - cardRect.top;
    const localLeft = canvasOffsetLeft + x + 12;
    const localTop = canvasOffsetTop + y + 10;
    const maxLeft = Math.max(10, cardEl.clientWidth - 12);
    tooltip.style.left = `${Math.max(10, Math.min(maxLeft, localLeft))}px`;
    tooltip.style.top = `${Math.max(10, localTop)}px`;
    tooltip.hidden = false;
  });
  canvas.addEventListener("mouseleave", () => { tooltip.hidden = true; });
}

async function refreshCard(symbol, rangeKey) {
  const state = cardState.get(symbol);
  if (!state) return;
  const cardEl = state.cardEl;
  const priceEl = cardEl.querySelector(".price");
  const statusEl = cardEl.querySelector(".status");
  const canvas = cardEl.querySelector(".chart");
  const tvLink = cardEl.querySelector(".tradingview-link");
  setActiveRange(cardEl, rangeKey);
  setStatus(statusEl, "Loading...");
  setSymbolTitle(cardEl, symbol, false);
  cardEl.classList.remove("not-found");
  tvLink.classList.remove("disabled");
  tvLink.tabIndex = 0;
  try {
    const data = await fetchChartData(symbol, rangeKey);
    priceEl.textContent = formatPrice(data.currentPrice, data.currency);
    setStatus(statusEl, `${data.delta >= 0 ? "+" : ""}${data.delta.toFixed(2)} (${data.deltaPct.toFixed(2)}%)`, data.delta >= 0 ? "pos" : "neg");
    drawChart(canvas, data.candles, activeChartMode);
    state.chartData = { candles: data.candles, currency: data.currency };
    state.activeRange = rangeKey;
  } catch (err) {
    priceEl.textContent = "--";
    setStatus(statusEl, `Could not load data: ${err.message}`, "neg");
    setSymbolTitle(cardEl, symbol, true);
    cardEl.classList.add("not-found");
    tvLink.classList.add("disabled");
    tvLink.tabIndex = -1;
    state.chartData = null;
  }
}

function createRangeButtons(symbol, cardEl) {
  const wrapper = cardEl.querySelector(".ranges");
  wrapper.textContent = "";
  RANGE_CONFIG.forEach((range) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "range-btn";
    btn.dataset.range = range.key;
    btn.textContent = range.label;
    btn.addEventListener("click", () => refreshCard(symbol, range.key));
    wrapper.appendChild(btn);
  });
}

function createCard(symbol) {
  const fragment = template.content.cloneNode(true);
  const cardEl = fragment.querySelector(".card");
  setSymbolTitle(cardEl, symbol, false);
  cardEl.querySelector(".price").textContent = "--";
  cardEl.querySelector(".tradingview-link").href = `https://www.tradingview.com/symbols/${encodeURIComponent(symbol)}/`;
  const tooltip = document.createElement("div");
  tooltip.className = "chart-tooltip";
  tooltip.hidden = true;
  cardEl.appendChild(tooltip);
  createRangeButtons(symbol, cardEl);
  setupChartHover(symbol, cardEl);
  return cardEl;
}

function renderCards(symbols) {
  const next = new Set(symbols);
  cardState.forEach((_state, symbol) => {
    if (!next.has(symbol)) {
      cardState.get(symbol)?.cardEl.remove();
      cardState.delete(symbol);
    }
  });
  if (!symbols.length) {
    let hint = grid.querySelector(".hint");
    if (!hint) {
      hint = document.createElement("p");
      hint.className = "hint";
      hint.textContent = "Enter at least one valid symbol.";
      grid.appendChild(hint);
    }
    return;
  }
  grid.querySelector(".hint")?.remove();
  symbols.forEach((symbol) => {
    if (!cardState.has(symbol)) cardState.set(symbol, { cardEl: createCard(symbol), activeRange: "1d", chartData: null });
    grid.appendChild(cardState.get(symbol).cardEl);
  });
}

function updateFromInput() {
  const symbols = parseSymbols(symbolsInput.value);
  if (JSON.stringify(symbols) === JSON.stringify(lastParsedSymbols)) return;
  lastParsedSymbols = symbols;
  location.hash = encodeURIComponent(symbols.join(","));
  setCookie(SYMBOLS_COOKIE_NAME, symbols.join(","), SYMBOLS_COOKIE_DAYS);
  renderCards(symbols);
  symbols.forEach((s) => refreshCard(s, "1d"));
}

function scheduleUpdate() {
  clearTimeout(debounceId);
  debounceId = setTimeout(updateFromInput, 700);
}

symbolsInput.addEventListener("input", scheduleUpdate);
symbolsInput.addEventListener("input", scheduleAutocompleteUpdate);
symbolsInput.addEventListener("keydown", handleAutocompleteKeydown);
symbolsInput.addEventListener("blur", () => {
  updateFromInput();
  setTimeout(hideAutocomplete, 100);
});
document.addEventListener("click", (event) => {
  if (event.target === symbolsInput || autocompleteEl.contains(event.target)) return;
  hideAutocomplete();
});
themeToggle.addEventListener("click", toggleTheme);
chartModeToggle.addEventListener("click", toggleChartMode);
window.addEventListener("resize", () => {
  clearTimeout(resizeDebounceId);
  resizeDebounceId = setTimeout(redrawAllCharts, 120);
});

(function init() {
  applyTheme(localStorage.getItem("stockTheme") === "dark" ? "dark" : "light");
  applyChartMode(localStorage.getItem(CHART_MODE_STORAGE_KEY) || "candle");
  const symbols = setInitialSymbols();
  lastParsedSymbols = symbols;
  renderCards(symbols);
  symbols.forEach((s) => refreshCard(s, "1d"));
})();
