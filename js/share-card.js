/* Generates a privacy-friendly 1080x1350 PNG share card purely on HTML5 Canvas.
 * No external image libraries or uploads required.
 */
(function (root) {
    "use strict";

    function roundRect(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
    }

    function truncateText(ctx, text, maxWidth) {
        const str = String(text || "");
        if (ctx.measureText(str).width <= maxWidth) return str;
        let out = str;
        while (out.length > 1 && ctx.measureText(out + "…").width > maxWidth) {
            out = out.slice(0, -1);
        }
        return out + "…";
    }

    function downloadShareCard(data) {
        const W = 1080;
        const H = 1350;
        const canvas = document.createElement("canvas");
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext("2d");
        const fontFamily = '"Outfit", system-ui, -apple-system, sans-serif';

        // Background
        const bg = ctx.createLinearGradient(0, 0, W, H);
        bg.addColorStop(0, "#0c0b12");
        bg.addColorStop(0.5, "#151221");
        bg.addColorStop(1, "#0f0d18");
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, W, H);

        // Soft accent glows
        const g1 = ctx.createRadialGradient(860, 120, 40, 860, 120, 560);
        g1.addColorStop(0, "rgba(124, 92, 255, 0.40)");
        g1.addColorStop(1, "rgba(124, 92, 255, 0)");
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, W, H);

        const g2 = ctx.createRadialGradient(180, 320, 40, 180, 320, 480);
        g2.addColorStop(0, "rgba(255, 107, 157, 0.28)");
        g2.addColorStop(1, "rgba(255, 107, 157, 0)");
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, W, H);

        // Header
        ctx.fillStyle = "#9d96b0";
        ctx.font = `600 22px ${fontFamily}`;
        ctx.fillText("BROWSING WRAPPED", 72, 104);

        const titleGrad = ctx.createLinearGradient(72, 0, 760, 0);
        titleGrad.addColorStop(0, "#ffffff");
        titleGrad.addColorStop(0.6, "#dfd6ff");
        titleGrad.addColorStop(1, "#ff9dc0");
        ctx.fillStyle = titleGrad;
        ctx.font = `700 84px ${fontFamily}`;
        ctx.fillText(`${data.yearLabel}`, 72, 196);

        ctx.fillStyle = "#9d96b0";
        ctx.font = `400 28px ${fontFamily}`;
        ctx.fillText("Generated locally in the browser · 100% private", 72, 246);

        // KPI grid (2x2)
        const kpis = [
            ["Total Visits", data.stats.totalVisits.toLocaleString()],
            ["Search Visits", data.stats.searchVisits.toLocaleString()],
            ["Unique Queries", data.stats.uniqueQueries.toLocaleString()],
            ["Unique Sites", data.stats.uniqueDomains.toLocaleString()],
        ];
        const cardW = 456;
        const cardH = 148;
        const startX = 72;
        const startY = 292;
        kpis.forEach(([label, value], i) => {
            const col = i % 2;
            const row = Math.floor(i / 2);
            const x = startX + col * (cardW + 24);
            const y = startY + row * (cardH + 20);
            roundRect(ctx, x, y, cardW, cardH, 24);
            ctx.fillStyle = "rgba(28, 24, 42, 0.8)";
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
            ctx.lineWidth = 2;
            ctx.stroke();

            ctx.fillStyle = "#9d96b0";
            ctx.font = `600 20px ${fontFamily}`;
            ctx.fillText(label.toUpperCase(), x + 32, y + 54);

            ctx.fillStyle = "#f4f2f8";
            ctx.font = `700 50px ${fontFamily}`;
            ctx.fillText(value, x + 32, y + 114);
        });

        // Highlights strip (Peak Month & Peak Hour)
        const stripY = 640;
        roundRect(ctx, 72, stripY, W - 144, 112, 24);
        ctx.fillStyle = "rgba(124, 92, 255, 0.14)";
        ctx.fill();
        ctx.strokeStyle = "rgba(124, 92, 255, 0.35)";
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = "#c4b8e8";
        ctx.font = `600 18px ${fontFamily}`;
        ctx.fillText("PEAK MONTH", 108, stripY + 42);
        ctx.fillText("PEAK HOUR", 440, stripY + 42);
        ctx.fillText("ACTIVE DAYS", 740, stripY + 42);

        ctx.fillStyle = "#ffffff";
        ctx.font = `700 32px ${fontFamily}`;
        ctx.fillText(data.peakMonth.label || "—", 108, stripY + 86);
        ctx.fillText(data.peakHour.label || "—", 440, stripY + 86);
        ctx.fillText(`${data.stats.activeDays.toLocaleString()}`, 740, stripY + 86);

        // Top 5 Lists
        const listY = 804;
        const listW = 456;

        function drawTopList(x, title, items, counts, accentColor) {
            roundRect(ctx, x, listY, listW, 380, 24);
            ctx.fillStyle = "rgba(28, 24, 42, 0.78)";
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 255, 255, 0.09)";
            ctx.lineWidth = 2;
            ctx.stroke();

            ctx.fillStyle = accentColor;
            ctx.font = `700 22px ${fontFamily}`;
            ctx.fillText(title, x + 28, listY + 48);

            const slice = items.slice(0, 5);
            if (!slice.length) {
                ctx.fillStyle = "#9d96b0";
                ctx.font = `400 22px ${fontFamily}`;
                ctx.fillText("No data yet", x + 28, listY + 112);
                return;
            }
            slice.forEach((label, idx) => {
                const ry = listY + 104 + idx * 54;
                ctx.fillStyle = "#9d96b0";
                ctx.font = `600 22px ${fontFamily}`;
                ctx.fillText(`${idx + 1}.`, x + 28, ry);

                ctx.fillStyle = "#f4f2f8";
                ctx.font = `500 22px ${fontFamily}`;
                ctx.fillText(truncateText(ctx, label, 286), x + 64, ry);

                ctx.fillStyle = "#c4b8e8";
                ctx.font = `600 20px ${fontFamily}`;
                const cText = counts[idx].toLocaleString();
                const cw = ctx.measureText(cText).width;
                ctx.fillText(cText, x + listW - 28 - cw, ry);
            });
        }

        drawTopList(72, "TOP SEARCHES", data.labels, data.counts, "#ff6b9d");
        drawTopList(552, "TOP SITES", data.domainLabels, data.domainCounts, "#9e85ff");

        // Footer
        const footText = data.firstSearch.query
            ? `First search: "${truncateText(ctx, data.firstSearch.query, 560)}"`
            : "Your year in the address bar";
        ctx.fillStyle = "#9d96b0";
        ctx.font = `400 22px ${fontFamily}`;
        ctx.fillText(footText, 72, 1252);

        ctx.fillStyle = "rgba(244, 242, 248, 0.45)";
        ctx.font = `500 20px ${fontFamily}`;
        ctx.fillText("browsing_wrapped", 72, 1296);

        const link = document.createElement("a");
        link.download = `browsing-wrapped-${String(data.yearLabel).toLowerCase().replace(/\s+/g, "-")}.png`;
        link.href = canvas.toDataURL("image/png");
        document.body.appendChild(link);
        link.click();
        link.remove();
    }

    root.BrowsingWrappedShare = { downloadShareCard };
})(typeof globalThis !== "undefined" ? globalThis : window);
