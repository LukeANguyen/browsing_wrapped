# Browsing Wrapped

A **100% client-side** Browsing Wrapped web app that turns your browsing history into your top searches, most visited sites, monthly & hourly activity charts, first/latest searches, busiest day, and a downloadable PNG share card.

Everything is parsed **locally in your browser** — there is no backend server, no account required, and your browsing history never leaves your device.

## Why client-side instead of Flask?

Earlier versions of this repo used a local Flask server (`app.py`) reading Windows `%LOCALAPPDATA%` directly. That couldn't work when hosted for other people because remote servers can't access a visitor's filesystem and browsers sandbox websites from reading history. Converting it into a static web app fixes hosting, removes privacy risk, and lets anyone run it free on GitHub Pages.

## Supported data sources

1. **Google Takeout JSON (recommended for a full-year Wrapped)**
   - Go to [takeout.google.com](https://takeout.google.com/) → **Deselect all**
   - Check **Chrome** (exports `Takeout/Chrome/History.json` or `BrowserHistory.json`)
   - Optionally also check **My Activity → Search** (exports `Takeout/My Activity/Search/MyActivity.json`)
   - Export, unzip, and drop one or both files onto the page (overlapping entries are deduplicated automatically).
   - *Note:* If you have a custom Chrome Sync passphrase enabled, Google can't read your synced history and Takeout won't include it.
2. **Local browser SQLite history databases (parsed via `sql.js` WebAssembly)**
   - Chromium (`History` from Chrome, Edge, Brave, Arc, Vivaldi, Opera) — *note: Chrome automatically prunes local history after ~90 days.*
   - Firefox (`places.sqlite`)
   - Safari (`History.db`)

Also includes a **Try sample data** button so visitors can preview the dashboard immediately without exporting anything first.

## Features

- Total visits, search visits, unique queries, unique sites, and active days KPIs
- First search, latest search, and busiest day highlight cards (local timezone)
- Monthly activity bar chart with **Searches / All visits** toggle
- Top 10 search queries (properly decoded with `URLSearchParams`, skipping pagination like `start=10`, counting individual visits within the selected period across Google, Bing, DuckDuckGo, Brave Search, and Yahoo)
- Top 10 most visited domains (doughnut chart)
- Activity by hour of day chart (local timezone)
- Year selector (individual years or **All years**)
- Privacy filters to hide specific queries or domains before sharing
- Downloadable 1080×1350 PNG share card generated on HTML5 Canvas

## Hosting on GitHub Pages

1. Push/merge to `main`.
2. In the repo, go to **Settings → Pages**.
3. Under **Build and deployment**, select **Deploy from a branch**, pick `main` and `/ (root)`, and click **Save**.
4. Your site will be live at `https://lukeanguyen.github.io/browsing_wrapped/` with zero build step (`.nojekyll` is included).

## Local development & tests

Open `index.html` directly in a browser, or serve the folder locally:

```bash
python -m http.server 8000
```

Run the parser & stats unit tests with Node.js (v18+):

```bash
node --test tests/parser.test.mjs
```

*(The previous Flask prototype remains accessible in git history at commit `641b09b`.)*

## License

MIT — see [LICENSE](LICENSE).
