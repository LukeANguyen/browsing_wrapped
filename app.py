import os
import re
import shutil
import sqlite3
import tempfile
import urllib.parse
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

from flask import Flask, render_template

app = Flask(__name__)

GOOGLE_SEARCH_PATTERN = re.compile(
    r"https://www\.google\.[^/]+/search\?.*?[\?&]q=([^&]+)"
)


def webkit_ts_to_utc(microseconds: int) -> datetime:
    """Chrome visit_time: microseconds since 1601-01-01 UTC."""
    epoch = datetime(1601, 1, 1, tzinfo=timezone.utc)
    return epoch + timedelta(microseconds=microseconds)


def datetime_to_webkit_us(dt: datetime) -> int:
    epoch = datetime(1601, 1, 1, tzinfo=timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    delta = dt - epoch
    return int(delta.total_seconds() * 1_000_000)


def extract_google_query(url: str) -> str | None:
    match = GOOGLE_SEARCH_PATTERN.search(url)
    if not match:
        return None
    return urllib.parse.unquote(match.group(1)).lower()


def extract_domain(url: str) -> str | None:
    if not url or url.startswith(
        (
            "chrome://",
            "chrome-extension://",
            "file://",
            "about:",
            "edge://",
            "devtools://",
            "view-source:",
        )
    ):
        return None
    try:
        host = urllib.parse.urlparse(url).netloc.lower()
        if host.startswith("www."):
            host = host[4:]
        return host or None
    except Exception:
        return None


def _empty_payload(year: int, error: str | None):
    return {
        "ok": False,
        "error": error,
        "year": year,
        "labels": [],
        "counts": [],
        "domain_labels": [],
        "domain_counts": [],
        "month_labels": [],
        "month_counts": [],
        "first_search": {"query": None, "display": None},
        "last_search": {"query": None, "display": None},
        "stats": {
            "google_visit_events_ytd": 0,
            "unique_queries": 0,
            "url_rows_with_search": 0,
        },
    }


def load_wrapped_stats(year: int | None = None):
    year = year or datetime.now().year
    t0 = datetime_to_webkit_us(datetime(year, 1, 1, tzinfo=timezone.utc))
    t1 = datetime_to_webkit_us(datetime(year + 1, 1, 1, tzinfo=timezone.utc))

    local = os.getenv("LOCALAPPDATA")
    if not local:
        return _empty_payload(year, "LOCALAPPDATA is not set. This app expects Windows.")

    chrome_history = Path(local) / r"Google\Chrome\User Data\Default\History"
    if not chrome_history.is_file():
        return _empty_payload(
            year,
            "Chrome history was not found. Confirm the profile path, or quit Chrome and retry.",
        )

    temp_db = Path(tempfile.gettempdir()) / "browsing_wrapped_history.sqlite"
    try:
        shutil.copy2(chrome_history, temp_db)
    except OSError as exc:
        return _empty_payload(
            year,
            f"Could not copy history (Chrome may have the file open): {exc}",
        )

    conn = sqlite3.connect(temp_db)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    cur.execute("SELECT url, visit_count FROM urls")
    url_rows = cur.fetchall()

    queries = []
    domain_hits = Counter()
    rows_with_google_query = 0

    for row in url_rows:
        raw_url = row["url"]
        vc = int(row["visit_count"] or 0)
        q = extract_google_query(raw_url)
        if q:
            queries.append(q)
            rows_with_google_query += 1
        dom = extract_domain(raw_url)
        if dom and vc:
            domain_hits[dom] += vc

    top_q = Counter(queries).most_common(10)
    labels = [q for q, _ in top_q]
    counts = [c for _, c in top_q]

    top_d = domain_hits.most_common(10)
    domain_labels = [d for d, _ in top_d]
    domain_counts = [c for _, c in top_d]

    visit_sql = """
        SELECT u.url, v.visit_time
        FROM visits v
        JOIN urls u ON u.id = v.url
        WHERE v.visit_time >= ? AND v.visit_time < ?
          AND u.url LIKE '%://www.google.%/search%'
          AND instr(u.url, 'q=') > 0
        ORDER BY v.visit_time ASC
    """

    cur.execute(visit_sql, (t0, t1))
    year_google_visits = []
    for row in cur.fetchall():
        url = row["url"]
        q = extract_google_query(url)
        if not q:
            continue
        year_google_visits.append((int(row["visit_time"]), q))

    # One row per visit in `visits` for this year — not urls.visit_count (lifetime).
    google_visit_events_ytd = len(year_google_visits)

    first_search = {"query": None, "display": None}
    last_search = {"query": None, "display": None}
    if year_google_visits:
        ts_first, q_first = year_google_visits[0]
        ts_last, q_last = year_google_visits[-1]
        dt_first = webkit_ts_to_utc(ts_first)
        dt_last = webkit_ts_to_utc(ts_last)
        first_search = {
            "query": q_first,
            "display": dt_first.strftime("%b %d, %Y · %I:%M %p"),
        }
        last_search = {
            "query": q_last,
            "display": dt_last.strftime("%b %d, %Y · %I:%M %p"),
        }

    month_counts_map = Counter()
    for ts, _ in year_google_visits:
        m = webkit_ts_to_utc(ts).month
        month_counts_map[m] += 1

    month_names = [
        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec",
    ]
    month_labels = month_names
    month_counts = [month_counts_map[i] for i in range(1, 13)]

    conn.close()
    try:
        temp_db.unlink(missing_ok=True)
    except OSError:
        pass

    return {
        "ok": True,
        "error": None,
        "year": year,
        "labels": labels,
        "counts": counts,
        "domain_labels": domain_labels,
        "domain_counts": domain_counts,
        "month_labels": month_labels,
        "month_counts": month_counts,
        "first_search": first_search,
        "last_search": last_search,
        "stats": {
            "google_visit_events_ytd": google_visit_events_ytd,
            "unique_queries": len(set(queries)),
            "url_rows_with_search": rows_with_google_query,
        },
    }


@app.route("/")
def index():
    data = load_wrapped_stats()
    return render_template("index.html", **data)


if __name__ == "__main__":
    app.run(debug=True)
