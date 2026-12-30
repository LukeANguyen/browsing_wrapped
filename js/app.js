/* Browsing Wrapped — static client-side UI controller.
 * All files are parsed strictly in memory inside the user's browser.
 */
(function () {
    "use strict";

    const parser = window.BrowsingWrappedParser;
    const sqlite = window.BrowsingWrappedSqlite;
    const share = window.BrowsingWrappedShare;

    const state = {
        events: [],
        sourceLabels: [],
        notes: [],
        selectedYear: String(new Date().getFullYear()),
        monthMetric: "searches", // "searches" | "visits"
        excludedQueries: [],
        excludedDomains: [],
        currentStats: null,
        isDemo: false,
        charts: {},
    };

    const el = {
        heroBadgeText: document.getElementById("heroBadgeText"),
        heroTitle: document.getElementById("heroTitle"),
        heroActions: document.getElementById("heroActions"),
        btnShareCard: document.getElementById("btnShareCard"),
        btnReset: document.getElementById("btnReset"),
        statusBox: document.getElementById("statusBox"),
        importPanel: document.getElementById("importPanel"),
        dropzone: document.getElementById("dropzone"),
        fileInput: document.getElementById("fileInput"),
        btnChooseFiles: document.getElementById("btnChooseFiles"),
        btnDemo: document.getElementById("btnDemo"),
        dashboard: document.getElementById("dashboard"),
        sourceSummary: document.getElementById("sourceSummary"),
        yearSelect: document.getElementById("yearSelect"),
        btnAddMore: document.getElementById("btnAddMore"),
        // KPIs
        kpiTotalVisits: document.getElementById("kpiTotalVisits"),
        kpiSearchVisits: document.getElementById("kpiSearchVisits"),
        kpiSearchLabel: document.getElementById("kpiSearchLabel"),
        kpiUniqueQueries: document.getElementById("kpiUniqueQueries"),
        kpiUniqueDomains: document.getElementById("kpiUniqueDomains"),
        kpiActiveDays: document.getElementById("kpiActiveDays"),
        // Highlights
        cardFirst: document.getElementById("cardFirst"),
        firstTitle: document.getElementById("firstTitle"),
        firstQuery: document.getElementById("firstQuery"),
        firstWhen: document.getElementById("firstWhen"),
        cardLast: document.getElementById("cardLast"),
        lastTitle: document.getElementById("lastTitle"),
        lastQuery: document.getElementById("lastQuery"),
        lastWhen: document.getElementById("lastWhen"),
        cardPeak: document.getElementById("cardPeak"),
        peakSummary: document.getElementById("peakSummary"),
        peakWhen: document.getElementById("peakWhen"),
        // Charts
        monthChartTitle: document.getElementById("monthChartTitle"),
        monthChartHint: document.getElementById("monthChartHint"),
        btnMetricSearches: document.getElementById("btnMetricSearches"),
        btnMetricVisits: document.getElementById("btnMetricVisits"),
        // Privacy filters
        inputHideQuery: document.getElementById("inputHideQuery"),
        btnHideQuery: document.getElementById("btnHideQuery"),
        inputHideDomain: document.getElementById("inputHideDomain"),
        btnHideDomain: document.getElementById("btnHideDomain"),
        filterChips: document.getElementById("filterChips"),
    };

    function showStatus(messages) {
        el.statusBox.innerHTML = "";
        if (!messages.length) {
            el.statusBox.hidden = true;
            return;
        }
        el.statusBox.hidden = false;
        for (const msg of messages) {
            const div = document.createElement("div");
            div.className = `alert${msg.kind ? ` ${msg.kind}` : ""}`;
            div.setAttribute("role", msg.kind === "error" ? "alert" : "status");
            div.textContent = msg.text;
            el.statusBox.appendChild(div);
        }
    }

    function destroyChart(id) {
        if (state.charts[id]) {
            state.charts[id].destroy();
            delete state.charts[id];
        }
    }

    function ensureCanvas(boxId, canvasId) {
        const box = document.getElementById(boxId);
        box.innerHTML = "";
        const canvas = document.createElement("canvas");
        canvas.id = canvasId;
        box.appendChild(canvas);
        return canvas;
    }

    function showEmptyChart(boxId, message) {
        const box = document.getElementById(boxId);
        box.innerHTML = "";
        const p = document.createElement("p");
        p.className = "empty-chart";
        p.textContent = message;
        box.appendChild(p);
    }

    function configureChartDefaults() {
        if (!window.Chart) return;
        Chart.defaults.color = "#9d96b0";
        Chart.defaults.borderColor = "rgba(255,255,255,0.06)";
        Chart.defaults.font.family = "'Outfit', system-ui, sans-serif";
    }

    function padHue(v) {
        return (v + 14) % 360;
    }

    function gradientBar(ctx, c1, c2) {
        const g = ctx.createLinearGradient(0, 0, 0, 280);
        g.addColorStop(0, c1);
        g.addColorStop(1, c2);
        return g;
    }

    function populateYearSelect() {
        const years = parser.getAvailableYears(state.events);
        const currentCalYear = new Date().getFullYear();

        // Pick default year if current selection isn't present
        if (state.selectedYear !== "all") {
            const numeric = Number(state.selectedYear);
            if (!years.includes(numeric)) {
                state.selectedYear = years.includes(currentCalYear)
                    ? String(currentCalYear)
                    : years.length
                    ? String(years[0])
                    : "all";
            }
        }

        el.yearSelect.innerHTML = "";
        for (const y of years) {
            const opt = document.createElement("option");
            opt.value = String(y);
            opt.textContent = String(y);
            el.yearSelect.appendChild(opt);
        }
        const allOpt = document.createElement("option");
        allOpt.value = "all";
        allOpt.textContent = "All years";
        el.yearSelect.appendChild(allOpt);

        el.yearSelect.value = state.selectedYear;
    }

    function renderChips() {
        el.filterChips.innerHTML = "";
        const items = [
            ...state.excludedQueries.map((v) => ({ kind: "query", value: v })),
            ...state.excludedDomains.map((v) => ({ kind: "domain", value: v })),
        ];
        for (const item of items) {
            const chip = document.createElement("span");
            chip.className = "chip";
            const label = document.createElement("span");
            label.textContent = `Hidden ${item.kind}: ${item.value}`;
            const removeBtn = document.createElement("button");
            removeBtn.type = "button";
            removeBtn.setAttribute("aria-label", `Show ${item.value}`);
            removeBtn.textContent = "×";
            removeBtn.addEventListener("click", () => {
                if (item.kind === "query") {
                    state.excludedQueries = state.excludedQueries.filter((q) => q !== item.value);
                } else {
                    state.excludedDomains = state.excludedDomains.filter((d) => d !== item.value);
                }
                renderDashboard();
            });
            chip.appendChild(label);
            chip.appendChild(removeBtn);
            el.filterChips.appendChild(chip);
        }
    }

    function renderDashboard() {
        if (!state.events.length) {
            el.dashboard.hidden = true;
            el.heroActions.hidden = true;
            el.importPanel.hidden = false;
            el.heroTitle.textContent = `Browsing Wrapped ${new Date().getFullYear()}`;
            el.heroBadgeText.textContent = "100% client-side · Nothing leaves your device";
            return;
        }

        const data = parser.computeWrappedStats(state.events, {
            year: state.selectedYear,
            excludedQueries: state.excludedQueries,
            excludedDomains: state.excludedDomains,
        });
        state.currentStats = data;

        el.importPanel.hidden = true;
        el.dashboard.hidden = false;
        el.heroActions.hidden = false;

        el.heroTitle.textContent = `Browsing Wrapped ${data.yearLabel}`;
        el.heroBadgeText.textContent = state.isDemo
            ? "Sample preview · 100% client-side"
            : "100% client-side · Parsed locally in your browser";

        // Source summary
        el.sourceSummary.innerHTML = "";
        const strong = document.createElement("strong");
        strong.textContent = `${state.events.length.toLocaleString()} visits loaded`;
        el.sourceSummary.appendChild(strong);
        if (state.sourceLabels.length) {
            const tail = document.createTextNode(` from ${state.sourceLabels.join(" + ")}`);
            el.sourceSummary.appendChild(tail);
        }

        // KPIs
        el.kpiTotalVisits.textContent = data.stats.totalVisits.toLocaleString();
        el.kpiSearchLabel.textContent =
            data.year === "all" ? "Search visits (all time)" : `Search visits in ${data.yearLabel}`;
        el.kpiSearchVisits.textContent = data.stats.searchVisits.toLocaleString();
        el.kpiUniqueQueries.textContent = data.stats.uniqueQueries.toLocaleString();
        el.kpiUniqueDomains.textContent = data.stats.uniqueDomains.toLocaleString();
        el.kpiActiveDays.textContent = data.stats.activeDays.toLocaleString();

        // Highlight cards
        el.firstTitle.textContent =
            data.year === "all" ? "First recorded search" : `First search of ${data.yearLabel}`;
        if (data.firstSearch.query) {
            el.cardFirst.classList.remove("empty");
            el.firstQuery.textContent = data.firstSearch.query;
            el.firstWhen.textContent = `${data.firstSearch.display} · ${data.firstSearch.engine}`;
        } else {
            el.cardFirst.classList.add("empty");
            el.firstQuery.textContent = `No recorded searches in ${data.yearLabel}.`;
            el.firstWhen.textContent = "";
        }

        el.lastTitle.textContent =
            data.year === "all" ? "Latest recorded search" : `Latest search (${data.yearLabel})`;
        if (data.lastSearch.query) {
            el.cardLast.classList.remove("empty");
            el.lastQuery.textContent = data.lastSearch.query;
            el.lastWhen.textContent = `${data.lastSearch.display} · ${data.lastSearch.engine}`;
        } else {
            el.cardLast.classList.add("empty");
            el.lastQuery.textContent = `No recorded searches in ${data.yearLabel}.`;
            el.lastWhen.textContent = "";
        }

        if (data.peakDay.dateKey) {
            el.cardPeak.classList.remove("empty");
            el.peakSummary.textContent = `${data.peakDay.display} (${data.peakDay.count.toLocaleString()} visits)`;
            el.peakWhen.textContent = `Peak month: ${data.peakMonth.label || "—"} · Peak hour: ${data.peakHour.label || "—"}`;
        } else {
            el.cardPeak.classList.add("empty");
            el.peakSummary.textContent = "No activity in this range.";
            el.peakWhen.textContent = "";
        }

        // Toggle buttons
        el.btnMetricSearches.classList.toggle("active", state.monthMetric === "searches");
        el.btnMetricVisits.classList.toggle("active", state.monthMetric === "visits");

        renderChips();
        renderCharts(data);
    }

    function renderCharts(data) {
        if (!window.Chart) {
            showStatus([
                {
                    kind: "error",
                    text: "Chart.js could not be loaded from CDN. Check your internet connection and reload the page.",
                },
            ]);
            return;
        }
        configureChartDefaults();

        // 1. Monthly bar chart
        destroyChart("months");
        const isSearches = state.monthMetric === "searches";
        el.monthChartTitle.textContent = isSearches
            ? `Searches per month (${data.yearLabel})`
            : `All visits per month (${data.yearLabel})`;
        el.monthChartHint.textContent = isSearches
            ? "Individual search visits bucketed in your local timezone."
            : "All recorded page visits bucketed in your local timezone.";
        const monthSeries = isSearches ? data.monthSearchCounts : data.monthVisitCounts;
        if (monthSeries.some((v) => v > 0)) {
            const canvas = ensureCanvas("boxMonths", "chartMonths");
            state.charts.months = new Chart(canvas, {
                type: "bar",
                data: {
                    labels: data.monthLabels,
                    datasets: [
                        {
                            label: isSearches ? "Searches" : "Visits",
                            data: monthSeries,
                            borderRadius: 10,
                            borderSkipped: false,
                            backgroundColor: (c) =>
                                gradientBar(c.chart.ctx, "rgba(124,92,255,0.88)", "rgba(255,107,157,0.48)"),
                        },
                    ],
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        x: { grid: { display: false } },
                        y: { beginAtZero: true, ticks: { precision: 0 } },
                    },
                },
            });
        } else {
            showEmptyChart("boxMonths", isSearches ? "No search visits found for this range." : "No visits found for this range.");
        }

        // 2. Top 10 Search Queries
        destroyChart("queries");
        if (data.labels.length && data.counts.length) {
            const canvas = ensureCanvas("boxQueries", "chartQueries");
            state.charts.queries = new Chart(canvas, {
                type: "bar",
                indexAxis: "y",
                data: {
                    labels: data.labels,
                    datasets: [
                        {
                            label: "Visits",
                            data: data.counts,
                            borderRadius: 8,
                            borderSkipped: false,
                            backgroundColor: data.counts.map((_, i) => `hsla(${padHue(i * 47)}, 78%, 62%, 0.85)`),
                        },
                    ],
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        x: { beginAtZero: true, ticks: { precision: 0 } },
                        y: { grid: { display: false } },
                    },
                },
            });
        } else {
            showEmptyChart("boxQueries", "No search queries found for this range.");
        }

        // 3. Top 10 Domains
        destroyChart("domains");
        if (data.domainLabels.length && data.domainCounts.length) {
            const canvas = ensureCanvas("boxDomains", "chartDomains");
            const colors = data.domainLabels.map((_, i) => `hsla(${padHue(i * 53)}, 70%, 58%, 0.9)`);
            state.charts.domains = new Chart(canvas, {
                type: "doughnut",
                data: {
                    labels: data.domainLabels,
                    datasets: [
                        {
                            data: data.domainCounts,
                            backgroundColor: colors,
                            borderWidth: 2,
                            borderColor: "#151221",
                            hoverOffset: 8,
                        },
                    ],
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    cutout: "58%",
                    plugins: {
                        legend: {
                            position: "right",
                            labels: { boxWidth: 12, padding: 10, font: { size: 11 } },
                        },
                    },
                },
            });
        } else {
            showEmptyChart("boxDomains", "No website visits found for this range.");
        }

        // 4. Activity by Hour of Day
        destroyChart("hours");
        if (data.hourVisitCounts.some((v) => v > 0)) {
            const canvas = ensureCanvas("boxHours", "chartHours");
            state.charts.hours = new Chart(canvas, {
                type: "bar",
                data: {
                    labels: data.hourLabels,
                    datasets: [
                        {
                            label: "Visits",
                            data: data.hourVisitCounts,
                            borderRadius: 6,
                            borderSkipped: false,
                            backgroundColor: "rgba(255, 107, 157, 0.65)",
                        },
                    ],
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 12 } },
                        y: { beginAtZero: true, ticks: { precision: 0 } },
                    },
                },
            });
        } else {
            showEmptyChart("boxHours", "No hourly activity found for this range.");
        }
    }

    async function handleFiles(fileList, append) {
        const files = Array.from(fileList || []);
        if (!files.length) return;

        showStatus([{ kind: "note", text: `Reading ${files.length} file${files.length > 1 ? "s" : ""} locally…` }]);

        const collectedEvents = append && !state.isDemo ? state.events.slice() : [];
        const collectedLabels = append && !state.isDemo ? state.sourceLabels.slice() : [];
        const statusMessages = [];
        let loadedAny = false;

        for (const file of files) {
            const lowerName = file.name.toLowerCase();
            if (lowerName.endsWith(".zip")) {
                statusMessages.push({
                    kind: "error",
                    text: `"${file.name}" is a ZIP archive. Unzip it first, then drop Chrome/History.json (or BrowserHistory.json) or My Activity/Search/MyActivity.json.`,
                });
                continue;
            }

            try {
                const buffer = await file.arrayBuffer();
                const bytes = new Uint8Array(buffer);

                let result;
                if (parser.isSqliteBytes(bytes)) {
                    result = await sqlite.parseSqliteHistory(bytes, file.name);
                } else {
                    const text = new TextDecoder("utf-8").decode(bytes);
                    let json;
                    try {
                        json = JSON.parse(text);
                    } catch {
                        throw new Error(
                            `"${file.name}" isn't valid JSON or a SQLite history database. Drop Google Takeout JSON (History.json / MyActivity.json) or a browser SQLite file (Chrome History, Firefox places.sqlite, Safari History.db).`
                        );
                    }
                    result = parser.parseTakeoutJson(json, file.name);
                }

                collectedEvents.push(...result.events);
                collectedLabels.push(result.sourceLabel);
                loadedAny = true;

                if (result.note) {
                    statusMessages.push({ kind: "note", text: result.note });
                }
                if (!result.events.length) {
                    statusMessages.push({
                        kind: "note",
                        text: `"${file.name}" parsed cleanly, but contained 0 browsing entries. If this came from Google Takeout, confirm Chrome Sync was enabled without a custom sync passphrase.`,
                    });
                }
            } catch (err) {
                statusMessages.push({
                    kind: "error",
                    text: err && err.message ? err.message : `Could not read "${file.name}".`,
                });
            }
        }

        if (loadedAny) {
            state.events = parser.deduplicateEvents(collectedEvents);
            state.sourceLabels = collectedLabels;
            state.isDemo = false;
            if (!append) {
                state.excludedQueries = [];
                state.excludedDomains = [];
            }
            populateYearSelect();
            renderDashboard();
        }

        showStatus(statusMessages);
        el.fileInput.value = "";
    }

    function loadDemo() {
        const year = new Date().getFullYear();
        state.events = parser.generateDemoEvents(year);
        state.sourceLabels = ["Built-in sample data"];
        state.selectedYear = String(year);
        state.excludedQueries = [];
        state.excludedDomains = [];
        state.isDemo = true;
        populateYearSelect();
        showStatus([
            {
                kind: "note",
                text: "Viewing sample data. Click “Reset / Load new file” anytime to inspect your own browsing history privately.",
            },
        ]);
        renderDashboard();
    }

    function resetAll() {
        state.events = [];
        state.sourceLabels = [];
        state.excludedQueries = [];
        state.excludedDomains = [];
        state.currentStats = null;
        state.isDemo = false;
        Object.keys(state.charts).forEach(destroyChart);
        showStatus([]);
        renderDashboard();
    }

    function addHideQuery() {
        const q = parser.normalizeQuery(el.inputHideQuery.value);
        if (!q) return;
        if (!state.excludedQueries.includes(q)) {
            state.excludedQueries.push(q);
            renderDashboard();
        }
        el.inputHideQuery.value = "";
    }

    function addHideDomain() {
        const d = el.inputHideDomain.value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
        if (!d) return;
        if (!state.excludedDomains.includes(d)) {
            state.excludedDomains.push(d);
            renderDashboard();
        }
        el.inputHideDomain.value = "";
    }

    // Wire events
    let appendMode = false;
    el.btnChooseFiles.addEventListener("click", (e) => {
        e.stopPropagation();
        appendMode = false;
        el.fileInput.click();
    });
    el.btnAddMore.addEventListener("click", () => {
        appendMode = true;
        el.fileInput.click();
    });
    el.dropzone.addEventListener("click", () => {
        appendMode = false;
        el.fileInput.click();
    });
    el.dropzone.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            appendMode = false;
            el.fileInput.click();
        }
    });
    el.fileInput.addEventListener("change", () => {
        handleFiles(el.fileInput.files, appendMode);
    });

    ["dragenter", "dragover"].forEach((evtName) => {
        el.dropzone.addEventListener(evtName, (e) => {
            e.preventDefault();
            el.dropzone.classList.add("dragover");
        });
    });
    ["dragleave", "drop"].forEach((evtName) => {
        el.dropzone.addEventListener(evtName, (e) => {
            e.preventDefault();
            el.dropzone.classList.remove("dragover");
        });
    });
    el.dropzone.addEventListener("drop", (e) => {
        handleFiles(e.dataTransfer.files, false);
    });

    el.btnDemo.addEventListener("click", (e) => {
        e.stopPropagation();
        loadDemo();
    });
    el.btnReset.addEventListener("click", resetAll);
    el.btnShareCard.addEventListener("click", () => {
        if (state.currentStats) share.downloadShareCard(state.currentStats);
    });
    el.yearSelect.addEventListener("change", () => {
        state.selectedYear = el.yearSelect.value;
        renderDashboard();
    });
    el.btnMetricSearches.addEventListener("click", () => {
        state.monthMetric = "searches";
        renderDashboard();
    });
    el.btnMetricVisits.addEventListener("click", () => {
        state.monthMetric = "visits";
        renderDashboard();
    });

    el.btnHideQuery.addEventListener("click", addHideQuery);
    el.inputHideQuery.addEventListener("keydown", (e) => {
        if (e.key === "Enter") addHideQuery();
    });
    el.btnHideDomain.addEventListener("click", addHideDomain);
    el.inputHideDomain.addEventListener("keydown", (e) => {
        if (e.key === "Enter") addHideDomain();
    });

    // Initial state
    renderDashboard();
})();
