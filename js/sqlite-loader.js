/* Lazy loader for sql.js (SQLite WebAssembly) and browser history DB extractors.
 * sql.js is only fetched from jsDelivr when a user actually drops a SQLite file.
 */
(function (root) {
    "use strict";

    const SQLJS_VERSION = "1.13.0";
    const SQLJS_CDN_BASE = `https://cdn.jsdelivr.net/npm/sql.js@${SQLJS_VERSION}/dist`;
    let sqlPromise = null;

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const existing = document.querySelector(`script[src="${src}"]`);
            if (existing) {
                if (typeof root.initSqlJs === "function") return resolve();
                existing.addEventListener("load", resolve, { once: true });
                existing.addEventListener("error", () => reject(new Error("Failed to load sql.js from CDN.")), {
                    once: true,
                });
                return;
            }
            const script = document.createElement("script");
            script.src = src;
            script.async = true;
            script.crossOrigin = "anonymous";
            script.onload = resolve;
            script.onerror = () =>
                reject(
                    new Error(
                        "Could not load SQLite reader (sql.js) from CDN. Check your connection or upload a Google Takeout JSON file instead."
                    )
                );
            document.head.appendChild(script);
        });
    }

    async function getSql() {
        if (!sqlPromise) {
            sqlPromise = (async () => {
                if (typeof root.initSqlJs !== "function") {
                    await loadScript(`${SQLJS_CDN_BASE}/sql-wasm.js`);
                }
                return root.initSqlJs({
                    locateFile: (file) => `${SQLJS_CDN_BASE}/${file}`,
                });
            })().catch((err) => {
                sqlPromise = null;
                throw err;
            });
        }
        return sqlPromise;
    }

    function listTables(db) {
        const res = db.exec("SELECT name FROM sqlite_master WHERE type='table'");
        if (!res.length) return new Set();
        return new Set(res[0].values.map((row) => String(row[0])));
    }

    function execRows(db, sql) {
        const res = db.exec(sql);
        if (!res.length) return [];
        const cols = res[0].columns;
        return res[0].values.map((values) => {
            const row = {};
            for (let i = 0; i < cols.length; i++) {
                row[cols[i]] = values[i];
            }
            return row;
        });
    }

    /**
     * Read Chrome/Edge/Brave/Arc (History), Firefox (places.sqlite), or Safari (History.db).
     */
    async function parseSqliteHistory(bytes, fileName) {
        const parser = root.BrowsingWrappedParser;
        if (!parser.isSqliteBytes(bytes)) {
            throw new Error(`"${fileName}" is not a valid SQLite database file.`);
        }

        const SQL = await getSql();
        const db = new SQL.Database(bytes);

        try {
            const tables = listTables(db);

            // Chromium family (Chrome, Edge, Brave, Arc, Vivaldi, Opera)
            if (tables.has("urls")) {
                let rows = [];
                if (tables.has("visits")) {
                    rows = execRows(
                        db,
                        `SELECT u.url AS url, u.title AS title, v.visit_time AS visitTime
                         FROM visits v
                         JOIN urls u ON u.id = v.url
                         WHERE v.visit_time > 0`
                    );
                }
                // Fallback if `visits` table is empty or missing
                if (!rows.length) {
                    rows = execRows(
                        db,
                        `SELECT url AS url, title AS title, last_visit_time AS visitTime
                         FROM urls
                         WHERE last_visit_time > 0`
                    );
                }
                const events = parser.buildEventsFromDbRows(rows, "chromium");
                return {
                    sourceLabel: `Chromium SQLite History${fileName ? ` · ${fileName}` : ""}`,
                    events,
                    rawCount: rows.length,
                    note: "Local Chromium History databases only keep roughly the last 90 days. For a full year, upload Google Takeout JSON.",
                };
            }

            // Firefox (places.sqlite)
            if (tables.has("moz_places")) {
                let rows = [];
                if (tables.has("moz_historyvisits")) {
                    rows = execRows(
                        db,
                        `SELECT p.url AS url, p.title AS title, v.visit_date AS visitTime
                         FROM moz_historyvisits v
                         JOIN moz_places p ON p.id = v.place_id
                         WHERE v.visit_date > 0`
                    );
                }
                if (!rows.length) {
                    rows = execRows(
                        db,
                        `SELECT url AS url, title AS title, last_visit_date AS visitTime
                         FROM moz_places
                         WHERE last_visit_date > 0`
                    );
                }
                const events = parser.buildEventsFromDbRows(rows, "firefox");
                return {
                    sourceLabel: `Firefox SQLite History${fileName ? ` · ${fileName}` : ""}`,
                    events,
                    rawCount: rows.length,
                };
            }

            // Safari (History.db)
            if (tables.has("history_items") && tables.has("history_visits")) {
                const rows = execRows(
                    db,
                    `SELECT i.url AS url, v.title AS title, v.visit_time AS visitTime
                     FROM history_visits v
                     JOIN history_items i ON i.id = v.history_item
                     WHERE v.visit_time > 0`
                );
                const events = parser.buildEventsFromDbRows(rows, "safari");
                return {
                    sourceLabel: `Safari SQLite History${fileName ? ` · ${fileName}` : ""}`,
                    events,
                    rawCount: rows.length,
                };
            }

            throw new Error(
                `Unrecognized SQLite schema in "${fileName}". Expected Chrome/Edge/Brave "History", Firefox "places.sqlite", or Safari "History.db".`
            );
        } finally {
            db.close();
        }
    }

    root.BrowsingWrappedSqlite = {
        parseSqliteHistory,
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
