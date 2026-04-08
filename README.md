# ![stockTracktor](./stockTractor_logo.png)

stockTracktor is a lightweight stock dashboard that lets you track multiple symbols at once, view quick price movement, and switch chart ranges from a single page.

## What It Does

- Tracks multiple symbols from one comma-separated input.
- Saves your symbols in the URL hash and cookies so the list persists.
- Shows latest price, change, and percent change per symbol card.
- Supports multiple chart ranges (`1H`, `1D`, `5D`, `1M`, `6M`, `YTD`, `1Y`).
- Provides candlestick/line graph toggle and dark/light theme toggle.
- Offers autocomplete suggestions via backend Yahoo search proxy.

## How To Use

1. Install dependencies with `npm install`.
2. Start the server with `npm start`.
3. Open `http://localhost:3000` in your browser.
4. Enter symbols in the input field (example: `AAPL, MSFT, GOOGL`).
5. Use the range buttons on each card to change timeframe.
6. Use the top-right buttons to switch chart mode and theme.
7. Click **Open in TradingView** on any card for deeper analysis, some tradingview links might not work because different naming scheme.

## Data Source

- Frontend calls local backend endpoints (`/api/search`, `/api/chart`).
- Backend fetches Yahoo Finance data server-side with caching.
- Chart cache TTL: `1h` = 1 minute, all other ranges = 10 minutes.
- Search/autocomplete cache TTL: 30 minutes.

## API Endpoints

- `GET /api/search?q=<query>&limit=<n>`: autocomplete search results.
- `GET /api/chart?symbol=<symbol>&range=<range>&interval=<interval>&rangeKey=<key>`: chart payload from Yahoo.
- `GET /api/debug/cache?type=all|search|chart`: inspect in-memory cache entries (available only when `ENABLE_DEBUG_ENDPOINT=1`).

## Autocomplete Behavior

- Frontend sends search request only after 1 second of no typing.
- It sends once per query value and retriggers when input changes or regains focus.

## Notes

- Symbols are normalized to uppercase.
- If a symbol cannot be loaded, the card shows "cannot be found" state.
- This version requires a backend server and is not GitHub Pages-only.
- Expired cache is cleaned once at startup, then on `/api/search` at most once per minute.
- API routes have basic in-memory per-IP rate limiting.

## Environment Variables

- `PORT`: server port (default `3000`).
- `ENABLE_DEBUG_ENDPOINT`: set to `1` to expose `/api/debug/cache` (default off).
- `RATE_LIMIT_WINDOW_MS`: rate-limit window in milliseconds (default `60000`).
- `RATE_LIMIT_MAX_REQUESTS`: max requests per IP per window for `/api/search` and `/api/chart` (default `120`).

## Deploy on Render

- A ready `render.yaml` is included for one-click Render setup.
- It configures:
  - `buildCommand: npm ci`
  - `startCommand: npm start`
  - `NODE_VERSION=20`
  - `ENABLE_DEBUG_ENDPOINT=0`
  - `RATE_LIMIT_WINDOW_MS=60000`
  - `RATE_LIMIT_MAX_REQUESTS=120`
