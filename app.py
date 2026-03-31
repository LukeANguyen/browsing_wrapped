import os
import re
import shutil
import sqlite3
import tempfile
import urllib.parse
from collections import Counter
from pathlib import Path
from flask import Flask, render_template

app = Flask(__name__)

def get_top_google_queries(limit=10):
    # 1. Correct Path Handling
    chrome_history_path = Path(os.getenv("LOCALAPPDATA")) / r"Google\Chrome\User Data\Default\History"

    # 2. Safety: Copy the DB to a temp location so Chrome doesn't lock it
    temp_dir = tempfile.gettempdir()
    temp_db_path = Path(temp_dir) / "History_copy"
    
    # Check if history exists before copying
    if not chrome_history_path.exists():
        return ["No History Found"], [0]
        
    shutil.copy2(chrome_history_path, temp_db_path)

    # 3. Connect and Query
    conn = sqlite3.connect(temp_db_path)
    cursor = conn.cursor()
    
    try:
        cursor.execute("SELECT url FROM urls")
        urls = [row[0] for row in cursor.fetchall()]
    except sqlite3.OperationalError:
        return ["Database Error"], [0]
    finally:
        conn.close()

    # 4. Regex to find Google Search queries
    pattern = re.compile(r"https://www\.google\.[^/]+/search\?.*?[\?&]q=([^&]+)")
    queries = []

    for url in urls:
        match = pattern.search(url)
        if match:
            # Decode the URL (e.g., %20 to space)
            query = urllib.parse.unquote(match.group(1)).lower()
            queries.append(query)

    # 5. Count and return
    top = Counter(queries).most_common(limit)
    if not top:
        return ["No Queries Found"], [0]
        
    labels = [q for q, _ in top]
    counts = [c for _, c in top]
    return labels, counts

@app.route("/")
def index():
    labels, counts = get_top_google_queries()
    return render_template("index.html", labels=labels, counts=counts)

if __name__ == "__main__":
    app.run(debug=True)