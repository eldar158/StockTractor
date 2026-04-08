# ![stockTracktor](./stockTracktor_logo.png)

stockTracktor is a lightweight stock dashboard that lets you track multiple symbols at once, view quick price movement, and switch chart ranges from a single page.

## What It Does

- Tracks multiple symbols from one comma-separated input.
- Saves your symbols in the URL hash and cookies so the list persists.
- Shows latest price, change, and percent change per symbol card.
- Supports multiple chart ranges (`1H`, `1D`, `5D`, `1M`, `6M`, `YTD`, `1Y`).
- Provides candlestick/line graph toggle and dark/light theme toggle.
- Offers autocomplete suggestions from Yahoo Finance search.

## How To Use

1. Open `index.html` in your browser.
2. Enter symbols in the input field (example: `AAPL, MSFT, GOOGL`).
3. Use the range buttons on each card to change timeframe.
4. Use the top-right buttons to switch chart mode and theme.
5. Click **Open in TradingView** on any card for deeper analysis, some tradingview links might not work because different naming scheme.

## Data Source

- Chart and autocomplete data are fetched from Yahoo Finance public endpoints.

## Notes

- Symbols are normalized to uppercase.
- If a symbol cannot be loaded, the card shows "cannot be found" state.
- For GitHub Pages/custom-domain hosting, Yahoo requests use CORS proxy fallbacks automatically because Yahoo endpoints block direct browser CORS.
