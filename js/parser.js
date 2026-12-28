/* Browsing Wrapped — pure client-side parser & stats engine.
 * Works both in the browser (window.BrowsingWrappedParser) and in Node (module.exports).
 */
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory();
    } else {
        root.BrowsingWrappedParser = factory();
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";

    const WEBKIT_EPOCH_OFFSET_MS = 11644473600000; // 1601-01-01 to 1970-01-01
    const CORE_DATA_EPOCH_OFFSET_SEC = 978307200; // 2001-01-01 to 1970-01-01

    const MONTH_NAMES = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun",
        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];

    const IGNORED_SCHEMES = new Set([
        "chrome:",
        "chrome-extension:",
        "chrome-search:",
        "chrome-untrusted:",
        "devtools:",
        "edge:",
        "brave:",
        "arc:",
        "opera:",
        "vivaldi:",
        "moz-extension:",
        "safari-extension:",
        "safari-web-extension:",
        "about:",
        "file:",
        "view-source:",
        "data:",
        "blob:",
        "javascript:",
    ]);

    const SEARCHED_PREFIXES = [
        "Searched for ",
        "Recherché ",
        "Buscaste ",
        "Gesucht nach ",
    ];

    /**
     * Normalize whitespace and lowercase a search query string.
     */
    function normalizeQuery(raw) {
        if (typeof raw !== "string") return null;
        const cleaned = raw.replace(/\s+/g, " ").trim().toLowerCase();
        return cleaned.length ? cleaned : null;
    }

    /**
     * Safely parse a URL, returning null for invalid or non-http(s) URLs.
     */
    function safeParseUrl(rawUrl) {
        if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
        let parsed;
        try {
            parsed = new URL(rawUrl);
        } catch {
            return null;
        }
        if (IGNORED_SCHEMES.has(parsed.protocol)) return null;
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
        return parsed;
    }

    /**
     * Normalize a hostname to a readable domain label.
     */
    function extractDomain(rawUrl) {
        const parsed = safeParseUrl(rawUrl);
        if (!parsed) return null;
        let host = parsed.hostname.toLowerCase();
        if (host.startsWith("www.")) host = host.slice(4);
        if (host.startsWith("m.") && host.split(".").length >= 3) {
            host = host.slice(2);
        }
        return host || null;
    }

    /**
     * Detect if a URL is a web search query and return { query, engine } or null.
     * Skips pagination pages (start > 0 / first > 1 / b > 1) to avoid double-counting.
     */
    function extractSearchQuery(rawUrl) {
        const parsed = safeParseUrl(rawUrl);
        if (!parsed) return null;

        const host = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
        const path = parsed.pathname.toLowerCase();
        const params = parsed.searchParams;

        // Google Search (google.com, google.co.uk, google.de, ...)
        const isGoogle = /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host);
        if (isGoogle && (path === "/search" || path.startsWith("/search/"))) {
            const start = Number(params.get("start") || "0");
            if (Number.isFinite(start) && start > 0) return null;
            const query = normalizeQuery(params.get("q"));
            return query ? { query, engine: "Google" } : null;
        }

        // Bing Search
        if ((host === "bing.com" || host.endsWith(".bing.com")) && path === "/search") {
            const first = Number(params.get("first") || "1");
            if (Number.isFinite(first) && first > 1) return null;
            const query = normalizeQuery(params.get("q"));
            return query ? { query, engine: "Bing" } : null;
        }

        // DuckDuckGo
        if (host === "duckduckgo.com" || host.endsWith(".duckduckgo.com")) {
            const query = normalizeQuery(params.get("q"));
            if (query && (path === "/" || path === "/html/" || path === "/lite/")) {
                return { query, engine: "DuckDuckGo" };
            }
            return null;
        }

        // Brave Search
        if (host === "search.brave.com" && path === "/search") {
            const offset = Number(params.get("offset") || "0");
            if (Number.isFinite(offset) && offset > 0) return null;
            const query = normalizeQuery(params.get("q"));
            return query ? { query, engine: "Brave" } : null;
        }

        // Yahoo Search
        if (host.endsWith("search.yahoo.com") && path.startsWith("/search")) {
            const b = Number(params.get("b") || "1");
            if (Number.isFinite(b) && b > 1) return null;
            const query = normalizeQuery(params.get("p"));
            return query ? { query, engine: "Yahoo" } : null;
        }

        return null;
    }

    /**
     * Convert Chrome/Chromium WebKit microseconds (since 1601-01-01 UTC) to Unix ms.
     */
    function webkitUsToMs(microseconds) {
        const val = Number(microseconds);
        if (!Number.isFinite(val) || val <= 0) return null;
        return Math.round(val / 1000 - WEBKIT_EPOCH_OFFSET_MS);
    }

    /**
     * Convert Unix microseconds (Google Takeout BrowserHistory.json / Firefox) to Unix ms.
     */
    function unixUsToMs(microseconds) {
        const val = Number(microseconds);
        if (!Number.isFinite(val) || val <= 0) return null;
        return Math.round(val / 1000);
    }

    /**
     * Convert Safari Core Data seconds (since 2001-01-01 UTC) to Unix ms.
     */
    function coreDataSecToMs(seconds) {
        const val = Number(seconds);
        if (!Number.isFinite(val) || val <= 0) return null;
        return Math.round((val + CORE_DATA_EPOCH_OFFSET_SEC) * 1000);
    }

    /**
     * Extract a plain search string from a Google My Activity "title" when titleUrl is missing.
     */
    function extractQueryFromActivityTitle(title) {
        if (typeof title !== "string") return null;
        for (const prefix of SEARCHED_PREFIXES) {
            if (title.startsWith(prefix)) {
                return normalizeQuery(title.slice(prefix.length));
            }
        }
        return null;
    }

    /**
     * Detect whether a raw ArrayBuffer/Uint8Array begins with the SQLite magic header.
     */
    function isSqliteBytes(bytes) {
        if (!bytes || bytes.length < 16) return false;
        const magic = "SQLite format 3\0";
        for (let i = 0; i < magic.length; i++) {
            if (bytes[i] !== magic.charCodeAt(i)) return false;
        }
        return true;
    }

    /**
     * Parse Google Takeout Chrome JSON (BrowserHistory.json / History.json)
     * or Google Takeout My Activity JSON (MyActivity.json).
     * Returns { sourceLabel, events: Array<{ url, domain, query, engine, title, timestampMs, source }> }
     */
    function parseTakeoutJson(data, fileName) {
        const events = [];

        // Format A: Chrome Takeout { "Browser History": [ ... ] }
        if (data && typeof data === "object" && !Array.isArray(data) && Array.isArray(data["Browser History"])) {
            const rows = data["Browser History"];
            for (const row of rows) {
                if (!row || typeof row !== "object") continue;
                const url = typeof row.url === "string" ? row.url : null;
                const ts = unixUsToMs(row.time_usec);
                if (!url || ts === null) continue;
                const domain = extractDomain(url);
                if (!domain) continue;
                const search = extractSearchQuery(url);
                events.push({
                    url,
                    domain,
                    query: search ? search.query : null,
                    engine: search ? search.engine : null,
                    title: typeof row.title === "string" ? row.title : "",
                    timestampMs: ts,
                    source: "takeout-chrome",
                });
            }
            return {
                sourceLabel: `Google Takeout (Chrome History)${fileName ? ` · ${fileName}` : ""}`,
                events,
                rawCount: rows.length,
            };
        }

        // Format B: Google My Activity [ { header, title, titleUrl, time, products } ]
        if (Array.isArray(data)) {
            const looksLikeMyActivity =
                data.length === 0 ||
                data.some(
                    (row) =>
                        row &&
                        typeof row === "object" &&
                        ("header" in row || "titleUrl" in row || "products" in row) &&
                        "time" in row
                );

            if (!looksLikeMyActivity) {
                throw new Error(
                    "Unrecognized JSON array format. Expected Google Takeout MyActivity.json or Chrome History.json."
                );
            }

            for (const row of data) {
                if (!row || typeof row !== "object") continue;
                const ts = Date.parse(row.time);
                if (!Number.isFinite(ts)) continue;

                const header = typeof row.header === "string" ? row.header.toLowerCase() : "";
                const rawUrl = typeof row.titleUrl === "string" ? row.titleUrl : null;
                const isSearchProduct =
                    header === "search" ||
                    (Array.isArray(row.products) && row.products.some((p) => String(p).toLowerCase() === "search"));

                // Skip Google "Used <App>" / non-browsing entries without URLs unless it's a Search entry.
                const searchFromUrl = rawUrl ? extractSearchQuery(rawUrl) : null;
                const searchFromTitle =
                    !searchFromUrl && isSearchProduct ? extractQueryFromActivityTitle(row.title) : null;

                let domain = rawUrl ? extractDomain(rawUrl) : null;
                // Unwrap Google redirect URLs like https://www.google.com/url?q=https://target.com/...
                let finalUrl = rawUrl;
                if (rawUrl) {
                    const parsed = safeParseUrl(rawUrl);
                    if (
                        parsed &&
                        /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(parsed.hostname.toLowerCase()) &&
                        parsed.pathname === "/url"
                    ) {
                        const target = parsed.searchParams.get("q") || parsed.searchParams.get("url");
                        if (target) {
                            const targetDomain = extractDomain(target);
                            if (targetDomain) {
                                finalUrl = target;
                                domain = targetDomain;
                            }
                        }
                    }
                }

                if (!domain && searchFromTitle) {
                    domain = "google.com";
                }
                if (!domain) continue;

                const query = searchFromUrl ? searchFromUrl.query : searchFromTitle;
                const engine = searchFromUrl ? searchFromUrl.engine : searchFromTitle ? "Google" : null;

                events.push({
                    url: finalUrl || "",
                    domain,
                    query,
                    engine,
                    title: typeof row.title === "string" ? row.title : "",
                    timestampMs: ts,
                    source: "takeout-activity",
                });
            }

            return {
                sourceLabel: `Google Takeout (My Activity)${fileName ? ` · ${fileName}` : ""}`,
                events,
                rawCount: data.length,
            };
        }

        throw new Error(
            "Unrecognized JSON file. Upload Google Takeout Chrome/History.json (or BrowserHistory.json) or My Activity/MyActivity.json."
        );
    }

    /**
     * Normalize rows extracted from a Chromium, Firefox, or Safari SQLite history DB.
     */
    function buildEventsFromDbRows(rows, browserKind) {
        const events = [];
        for (const row of rows) {
            const url = row.url;
            const domain = extractDomain(url);
            if (!domain) continue;

            let ts = null;
            if (browserKind === "chromium") {
                ts = webkitUsToMs(row.visitTime);
            } else if (browserKind === "firefox") {
                ts = unixUsToMs(row.visitTime);
            } else if (browserKind === "safari") {
                ts = coreDataSecToMs(row.visitTime);
            }
            if (ts === null) continue;

            const search = extractSearchQuery(url);
            events.push({
                url,
                domain,
                query: search ? search.query : null,
                engine: search ? search.engine : null,
                title: typeof row.title === "string" ? row.title : "",
                timestampMs: ts,
                source: `sqlite-${browserKind}`,
            });
        }
        return events;
    }

    /**
     * Deduplicate overlapping events (e.g. when a user uploads both Chrome History.json
     * and MyActivity.json). Keeps repeated visits spaced more than 2 seconds apart.
     */
    function deduplicateEvents(events) {
        const seen = new Set();
        const deduped = [];
        for (const ev of events) {
            if (!ev || !Number.isFinite(ev.timestampMs)) continue;
            const bucket = Math.floor(ev.timestampMs / 2000);
            const key = ev.query
                ? `q|${ev.query}|${bucket}`
                : `u|${ev.url || ev.domain}|${bucket}`;
            if (seen.has(key)) continue;
            seen.add(key);
            deduped.push(ev);
        }
        deduped.sort((a, b) => a.timestampMs - b.timestampMs);
        return deduped;
    }

    /**
     * Return sorted unique local calendar years present in events (descending).
     */
    function getAvailableYears(events) {
        const years = new Set();
        for (const ev of events) {
            if (!ev || !Number.isFinite(ev.timestampMs)) continue;
            years.add(new Date(ev.timestampMs).getFullYear());
        }
        return Array.from(years).sort((a, b) => b - a);
    }

    /**
     * Format a timestamp in the user's local timezone.
     */
    function formatLocalDateTime(ts) {
        const d = new Date(ts);
        return new Intl.DateTimeFormat(undefined, {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit",
        }).format(d);
    }

    function formatLocalDate(dateKey) {
        const [y, m, d] = dateKey.split("-").map(Number);
        const dt = new Date(y, m - 1, d);
        return new Intl.DateTimeFormat(undefined, {
            month: "short",
            day: "numeric",
            year: "numeric",
        }).format(dt);
    }

    function formatHourLabel(hour) {
        if (hour === 0) return "12a";
        if (hour < 12) return `${hour}a`;
        if (hour === 12) return "12p";
        return `${hour - 12}p`;
    }

    function toLocalDateKey(dt) {
        const y = dt.getFullYear();
        const m = String(dt.getMonth() + 1).padStart(2, "0");
        const d = String(dt.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
    }

    function getTopEntries(map, limit) {
        return Array.from(map.entries())
            .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0])))
            .slice(0, limit);
    }

    /**
     * Compute all Wrapped stats for a selected year (number or "all") and optional exclusions.
     */
    function computeWrappedStats(events, options) {
        const opts = options || {};
        const selectedYear = opts.year === "all" ? "all" : Number(opts.year);
        const excludedQueries = new Set(
            (opts.excludedQueries || []).map((q) => normalizeQuery(q)).filter(Boolean)
        );
        const excludedDomains = new Set(
            (opts.excludedDomains || []).map((d) => String(d).trim().toLowerCase().replace(/^www\./, "")).filter(Boolean)
        );

        const filtered = [];
        for (const ev of events) {
            if (!ev || !Number.isFinite(ev.timestampMs)) continue;
            const dt = new Date(ev.timestampMs);
            if (selectedYear !== "all" && dt.getFullYear() !== selectedYear) continue;
            if (excludedDomains.has(ev.domain)) continue;
            if (ev.query && excludedQueries.has(ev.query)) continue;
            filtered.push({ ev, dt });
        }

        filtered.sort((a, b) => a.ev.timestampMs - b.ev.timestampMs);

        const monthSearchCounts = new Array(12).fill(0);
        const monthVisitCounts = new Array(12).fill(0);
        const hourVisitCounts = new Array(24).fill(0);
        const hourSearchCounts = new Array(24).fill(0);
        const queryCounts = new Map();
        const domainCounts = new Map();
        const engineCounts = new Map();
        const dayCounts = new Map();
        const searchEvents = [];

        for (const { ev, dt } of filtered) {
            const month = dt.getMonth();
            const hour = dt.getHours();
            const dayKey = toLocalDateKey(dt);

            monthVisitCounts[month] += 1;
            hourVisitCounts[hour] += 1;
            dayCounts.set(dayKey, (dayCounts.get(dayKey) || 0) + 1);
            domainCounts.set(ev.domain, (domainCounts.get(ev.domain) || 0) + 1);

            if (ev.query) {
                monthSearchCounts[month] += 1;
                hourSearchCounts[hour] += 1;
                queryCounts.set(ev.query, (queryCounts.get(ev.query) || 0) + 1);
                if (ev.engine) {
                    engineCounts.set(ev.engine, (engineCounts.get(ev.engine) || 0) + 1);
                }
                searchEvents.push(ev);
            }
        }

        const topQueries = getTopEntries(queryCounts, 10);
        const topDomains = getTopEntries(domainCounts, 10);
        const topEngines = getTopEntries(engineCounts, 5);

        const firstSearch = searchEvents.length
            ? {
                  query: searchEvents[0].query,
                  engine: searchEvents[0].engine || "Search",
                  display: formatLocalDateTime(searchEvents[0].timestampMs),
              }
            : { query: null, engine: null, display: null };

        const lastSearch = searchEvents.length
            ? {
                  query: searchEvents[searchEvents.length - 1].query,
                  engine: searchEvents[searchEvents.length - 1].engine || "Search",
                  display: formatLocalDateTime(searchEvents[searchEvents.length - 1].timestampMs),
              }
            : { query: null, engine: null, display: null };

        let peakDay = { dateKey: null, display: null, count: 0 };
        for (const [dateKey, count] of dayCounts.entries()) {
            if (count > peakDay.count) {
                peakDay = { dateKey, display: formatLocalDate(dateKey), count };
            }
        }

        let peakHourIndex = -1;
        let peakHourCount = 0;
        for (let h = 0; h < 24; h++) {
            if (hourVisitCounts[h] > peakHourCount) {
                peakHourCount = hourVisitCounts[h];
                peakHourIndex = h;
            }
        }

        let peakMonthIndex = -1;
        let peakMonthCount = 0;
        for (let m = 0; m < 12; m++) {
            if (monthVisitCounts[m] > peakMonthCount) {
                peakMonthCount = monthVisitCounts[m];
                peakMonthIndex = m;
            }
        }

        const spanDays =
            filtered.length >= 2
                ? Math.max(
                      1,
                      Math.round(
                          (filtered[filtered.length - 1].ev.timestampMs - filtered[0].ev.timestampMs) /
                              86400000
                      ) + 1
                  )
                : filtered.length === 1
                ? 1
                : 0;

        return {
            year: selectedYear,
            yearLabel: selectedYear === "all" ? "All Time" : String(selectedYear),
            monthLabels: MONTH_NAMES.slice(),
            monthSearchCounts,
            monthVisitCounts,
            hourLabels: Array.from({ length: 24 }, (_, h) => formatHourLabel(h)),
            hourVisitCounts,
            hourSearchCounts,
            labels: topQueries.map(([q]) => q),
            counts: topQueries.map(([, c]) => c),
            domainLabels: topDomains.map(([d]) => d),
            domainCounts: topDomains.map(([, c]) => c),
            engines: topEngines.map(([name, count]) => ({ name, count })),
            firstSearch,
            lastSearch,
            peakDay,
            peakHour:
                peakHourIndex >= 0
                    ? { hour: peakHourIndex, label: formatHourLabel(peakHourIndex), count: peakHourCount }
                    : { hour: null, label: null, count: 0 },
            peakMonth:
                peakMonthIndex >= 0
                    ? { month: peakMonthIndex, label: MONTH_NAMES[peakMonthIndex], count: peakMonthCount }
                    : { month: null, label: null, count: 0 },
            stats: {
                totalVisits: filtered.length,
                searchVisits: searchEvents.length,
                uniqueQueries: queryCounts.size,
                uniqueDomains: domainCounts.size,
                activeDays: dayCounts.size,
                spanDays,
                rangeStart: filtered.length ? formatLocalDateTime(filtered[0].ev.timestampMs) : null,
                rangeEnd: filtered.length ? formatLocalDateTime(filtered[filtered.length - 1].ev.timestampMs) : null,
            },
        };
    }

    /**
     * Generate realistic synthetic browsing events for the built-in Demo mode.
     */
    function generateDemoEvents(year) {
        const y = Number(year) || new Date().getFullYear();
        const queries = [
            ["python sqlite read locked file", 28, "Google"],
            ["best ramen near me", 21, "Google"],
            ["github pages custom domain", 17, "Google"],
            ["css grid auto fit minmax", 15, "Google"],
            ["sql.js wasm example", 14, "Google"],
            ["chart.js gradient bar", 12, "Google"],
            ["sourdough starter hydration ratio", 10, "DuckDuckGo"],
            ["how to export google takeout", 9, "Google"],
            ["flight deals to tokyo", 8, "Google"],
            ["mechanical keyboard tactile switches", 7, "Google"],
            ["javascript intl datetimeformat", 6, "Google"],
            ["trail running shoes review", 5, "Bing"],
            ["spotify wrapped canvas share card", 4, "Google"],
            ["minimalist desk setup ideas", 3, "Google"],
        ];

        const domains = [
            ["github.com", 210],
            ["youtube.com", 185],
            ["stackoverflow.com", 140],
            ["reddit.com", 125],
            ["developer.mozilla.org", 98],
            ["docs.python.org", 74],
            ["news.ycombinator.com", 65],
            ["wikipedia.org", 58],
            ["figma.com", 44],
            ["spotify.com", 36],
        ];

        // Simple deterministic PRNG so demo data is stable on reload.
        let seed = 42197 + y;
        const rand = () => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 4294967296;
        };

        const monthWeights = [0.7, 0.75, 1.0, 1.1, 1.35, 1.2, 0.9, 1.15, 1.45, 1.6, 1.3, 1.1];
        const totalWeight = monthWeights.reduce((a, b) => a + b, 0);
        const pickMonth = () => {
            let r = rand() * totalWeight;
            for (let m = 0; m < 12; m++) {
                r -= monthWeights[m];
                if (r <= 0) return m;
            }
            return 11;
        };

        const makeTimestamp = (m) => {
            const maxDay = new Date(y, m + 1, 0).getDate();
            const day = 1 + Math.floor(rand() * maxDay);
            // Bias slightly toward afternoon/evening browsing hours.
            const hourRoll = rand();
            const hour =
                hourRoll < 0.12
                    ? Math.floor(rand() * 8)
                    : hourRoll < 0.45
                    ? 9 + Math.floor(rand() * 6)
                    : 15 + Math.floor(rand() * 9);
            const minute = Math.floor(rand() * 60);
            return new Date(y, m, day, hour, minute, Math.floor(rand() * 60)).getTime();
        };

        const events = [];
        for (const [q, count, engine] of queries) {
            for (let i = 0; i < count; i++) {
                const m = pickMonth();
                const encoded = encodeURIComponent(q).replace(/%20/g, "+");
                let url = `https://www.google.com/search?q=${encoded}`;
                if (engine === "DuckDuckGo") url = `https://duckduckgo.com/?q=${encoded}`;
                if (engine === "Bing") url = `https://www.bing.com/search?q=${encoded}`;
                events.push({
                    url,
                    domain: engine === "DuckDuckGo" ? "duckduckgo.com" : engine === "Bing" ? "bing.com" : "google.com",
                    query: q,
                    engine,
                    title: `${q} - Search`,
                    timestampMs: makeTimestamp(m),
                    source: "demo",
                });
            }
        }

        for (const [domain, count] of domains) {
            for (let i = 0; i < count; i++) {
                const m = pickMonth();
                events.push({
                    url: `https://${domain}/page-${(i % 15) + 1}`,
                    domain,
                    query: null,
                    engine: null,
                    title: `Sample page on ${domain}`,
                    timestampMs: makeTimestamp(m),
                    source: "demo",
                });
            }
        }

        return deduplicateEvents(events);
    }

    return {
        MONTH_NAMES,
        normalizeQuery,
        extractDomain,
        extractSearchQuery,
        webkitUsToMs,
        unixUsToMs,
        coreDataSecToMs,
        isSqliteBytes,
        parseTakeoutJson,
        buildEventsFromDbRows,
        deduplicateEvents,
        getAvailableYears,
        computeWrappedStats,
        generateDemoEvents,
    };
});
