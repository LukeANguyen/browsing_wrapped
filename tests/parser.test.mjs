import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const parser = require("../js/parser.js");

test("extractSearchQuery decodes plus signs, percent-encoding, and regional Google domains", () => {
    assert.deepEqual(
        parser.extractSearchQuery("https://www.google.com/search?q=best+ramen+near+me&oq=best"),
        { query: "best ramen near me", engine: "Google" }
    );
    assert.deepEqual(
        parser.extractSearchQuery("https://google.co.uk/search?client=firefox&q=hello%20%20World%21"),
        { query: "hello world!", engine: "Google" }
    );
    assert.deepEqual(
        parser.extractSearchQuery("https://duckduckgo.com/?q=sql.js+wasm"),
        { query: "sql.js wasm", engine: "DuckDuckGo" }
    );
    assert.deepEqual(
        parser.extractSearchQuery("https://www.bing.com/search?q=github+pages"),
        { query: "github pages", engine: "Bing" }
    );
    assert.deepEqual(
        parser.extractSearchQuery("https://search.brave.com/search?q=privacy+browser"),
        { query: "privacy browser", engine: "Brave" }
    );
    assert.deepEqual(
        parser.extractSearchQuery("https://search.yahoo.com/search?p=vintage+bikes"),
        { query: "vintage bikes", engine: "Yahoo" }
    );
});

test("extractSearchQuery skips pagination pages and non-search URLs", () => {
    assert.equal(parser.extractSearchQuery("https://www.google.com/search?q=ramen&start=10"), null);
    assert.equal(parser.extractSearchQuery("https://www.bing.com/search?q=ramen&first=11"), null);
    assert.equal(parser.extractSearchQuery("https://search.brave.com/search?q=ramen&offset=1"), null);
    assert.equal(parser.extractSearchQuery("https://search.yahoo.com/search?p=ramen&b=11"), null);
    assert.equal(parser.extractSearchQuery("https://www.google.com/maps?q=coffee"), null);
    assert.equal(parser.extractSearchQuery("chrome://history/"), null);
    assert.equal(parser.extractSearchQuery("not a url"), null);
});

test("extractDomain strips www/m prefixes and ignores internal schemes", () => {
    assert.equal(parser.extractDomain("https://www.GitHub.com/LukeANguyen"), "github.com");
    assert.equal(parser.extractDomain("https://m.youtube.com/watch?v=123"), "youtube.com");
    assert.equal(parser.extractDomain("chrome-extension://abcdef/popup.html"), null);
    assert.equal(parser.extractDomain("file:///C:/Users/test.html"), null);
    assert.equal(parser.extractDomain("about:blank"), null);
});

test("epoch conversions match Chrome WebKit, Unix usec, and Safari Core Data epochs", () => {
    // 2025-01-01T00:00:00.000Z in Unix ms = 1735689600000
    const targetMs = Date.UTC(2025, 0, 1, 0, 0, 0);
    const webkitUs = (targetMs + 11644473600000) * 1000;
    const unixUs = targetMs * 1000;
    const coreDataSec = targetMs / 1000 - 978307200;

    assert.equal(parser.webkitUsToMs(webkitUs), targetMs);
    assert.equal(parser.unixUsToMs(unixUs), targetMs);
    assert.equal(parser.coreDataSecToMs(coreDataSec), targetMs);
    assert.equal(parser.webkitUsToMs(0), null);
});

test("isSqliteBytes detects SQLite header signature", () => {
    const header = new TextEncoder().encode("SQLite format 3\0extra bytes here");
    assert.equal(parser.isSqliteBytes(header), true);
    assert.equal(parser.isSqliteBytes(new TextEncoder().encode('{"Browser History": []}')), false);
});

test("parseTakeoutJson parses Chrome History.json and MyActivity.json and deduplicates overlap", () => {
    const jan2 = new Date(2026, 0, 2, 10, 0, 0).getTime();
    const feb5 = new Date(2026, 1, 5, 14, 30, 0).getTime();
    const mar8 = new Date(2026, 2, 8, 20, 15, 0).getTime();

    const chromeJson = {
        "Browser History": [
            {
                title: "best ramen - Google Search",
                url: "https://www.google.com/search?q=best+ramen",
                time_usec: jan2 * 1000,
            },
            {
                title: "best ramen - Google Search (paged)",
                url: "https://www.google.com/search?q=best+ramen&start=10",
                time_usec: (jan2 + 5000) * 1000,
            },
            {
                title: "best ramen - Google Search",
                url: "https://www.google.com/search?q=best+ramen",
                time_usec: feb5 * 1000,
            },
            {
                title: "GitHub",
                url: "https://www.github.com/LukeANguyen",
                time_usec: mar8 * 1000,
            },
            {
                title: "Internal page",
                url: "chrome://settings/",
                time_usec: mar8 * 1000,
            },
        ],
    };

    const activityJson = [
        {
            header: "Search",
            title: "Searched for best ramen",
            titleUrl: "https://www.google.com/search?q=best+ramen",
            time: new Date(jan2 + 500).toISOString(), // duplicates Chrome entry within 2s
            products: ["Search"],
        },
        {
            header: "Search",
            title: "Searched for python sqlite",
            // no titleUrl — fallback to title parsing
            time: new Date(mar8 + 60_000).toISOString(),
            products: ["Search"],
        },
        {
            header: "Search",
            title: "Visited Example",
            titleUrl: "https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Farticle",
            time: new Date(mar8 + 120_000).toISOString(),
            products: ["Search"],
        },
    ];

    const parsedChrome = parser.parseTakeoutJson(chromeJson, "History.json");
    const parsedActivity = parser.parseTakeoutJson(activityJson, "MyActivity.json");
    const combined = parser.deduplicateEvents([...parsedChrome.events, ...parsedActivity.events]);

    // 4 valid Chrome entries (internal ignored) + 2 non-duplicate Activity entries = 6
    assert.equal(combined.length, 6);

    const stats = parser.computeWrappedStats(combined, { year: 2026 });
    assert.equal(stats.stats.totalVisits, 6);
    assert.equal(stats.stats.searchVisits, 3); // 2x best ramen (pagination ignored, dup removed) + 1x python sqlite
    assert.equal(stats.stats.uniqueQueries, 2);
    assert.deepEqual(stats.labels, ["best ramen", "python sqlite"]);
    assert.deepEqual(stats.counts, [2, 1]);
    assert.equal(stats.firstSearch.query, "best ramen");
    assert.equal(stats.lastSearch.query, "python sqlite");
    assert.equal(stats.monthSearchCounts[0], 1); // Jan
    assert.equal(stats.monthSearchCounts[1], 1); // Feb
    assert.equal(stats.monthSearchCounts[2], 1); // Mar
    assert.equal(stats.domainLabels.includes("example.com"), true);
});

test("computeWrappedStats filters by year and respects privacy exclusions", () => {
    const t2025 = new Date(2025, 5, 10, 9, 0, 0).getTime();
    const t2026a = new Date(2026, 3, 1, 12, 0, 0).getTime();
    const t2026b = new Date(2026, 3, 2, 12, 0, 0).getTime();

    const events = [
        { url: "https://google.com/search?q=old", domain: "google.com", query: "old", engine: "Google", timestampMs: t2025 },
        { url: "https://google.com/search?q=secret", domain: "google.com", query: "secret", engine: "Google", timestampMs: t2026a },
        { url: "https://private.example/x", domain: "private.example", query: null, engine: null, timestampMs: t2026b },
        { url: "https://github.com/a", domain: "github.com", query: null, engine: null, timestampMs: t2026b },
    ];

    assert.deepEqual(parser.getAvailableYears(events), [2026, 2025]);

    const stats = parser.computeWrappedStats(events, {
        year: 2026,
        excludedQueries: ["SECRET"],
        excludedDomains: ["www.private.example"],
    });
    assert.equal(stats.stats.totalVisits, 1);
    assert.equal(stats.stats.searchVisits, 0);
    assert.deepEqual(stats.domainLabels, ["github.com"]);
});

test("parseTakeoutJson rejects unrecognized JSON objects", () => {
    assert.throws(() => parser.parseTakeoutJson({ hello: "world" }, "bad.json"), /Unrecognized JSON file/);
    assert.throws(() => parser.parseTakeoutJson([1, 2, 3], "bad-array.json"), /Unrecognized JSON array/);
});

test("generateDemoEvents produces populated stats for selected year", () => {
    const demo = parser.generateDemoEvents(2026);
    const stats = parser.computeWrappedStats(demo, { year: 2026 });
    assert.ok(stats.stats.totalVisits > 500);
    assert.ok(stats.stats.searchVisits > 100);
    assert.equal(stats.labels.length, 10);
    assert.equal(stats.domainLabels.length, 10);
    assert.ok(stats.firstSearch.query);
    assert.ok(stats.lastSearch.query);
});
