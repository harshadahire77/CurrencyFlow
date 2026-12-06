
(async () => {
    "use strict";

    if (
        window.__currencyFlowStorageInitialized ||
        window.__currencyFlowStorageStarting
    ) return;

    window.__currencyFlowStorageStarting = true;

    if (document.readyState === "loading") {
        await new Promise(resolve =>
            document.addEventListener(
                "DOMContentLoaded",
                resolve,
                { once: true }
            )
        );
    }

    if (!document.getElementById("convertBtn")) {
        window.__currencyFlowStorageStarting = false;
        return;
    }

    // Wait for Clerk authentication

    for (
        let i = 0;
        i < 120 &&
        !(window.Clerk?.user?.id && window.Clerk?.session?.id);
        i++
    ) {
        await new Promise(resolve => setTimeout(resolve, 250));
    }

    if (!(window.Clerk?.user?.id && window.Clerk?.session?.id)) {
        const message = document.getElementById("saveStatus");

        if (message) {
            message.textContent =
                "Clerk session unavailable. Sign in again and refresh.";
        }

        window.__currencyFlowStorageStarting = false;
        return;
    }

    // Dashboard elements

    const $ = id => document.getElementById(id);

    const amount = $("amount");
    const from = $("fromCurrency");
    const to = $("toCurrency");

    const convert = $("convertBtn");
    const result = $("result");
    const rate = $("rateText");

    const save = $("savePairBtn");
    const saveStatus = $("saveStatus");

    const canvas = $("rateChart");
    const summary = $("historySummary");

    if (!amount || !from || !to || !convert || !result || !rate) {
        window.__currencyFlowStorageStarting = false;
        return;
    }

    window.__currencyFlowStorageInitialized = true;
    window.__currencyFlowStorageStarting = false;

    console.info("CurrencyFlow dashboard initialized");

    const owner = window.Clerk.user.id;
    const sessionId = window.Clerk.session.id;

    const active = () =>
        !!owner &&
        window.Clerk?.user?.id === owner &&
        window.Clerk?.session?.id === sessionId;

    let busy = false;
    let chartSeq = 0;
    let activitySeq = 0;

    let points = [];
    let history = [];
    let favorites = [];

    let storageReady = false;
    let storageError = "";

    // Remove unwanted dashboard features

    const removedFeatures = [
        "multi-currency",
        "travel-budget",
        "exchange-fees",
        "currency-insights"
    ];

    removedFeatures.forEach(id => {
        $(id)?.remove();

        document.querySelectorAll("a[href]").forEach(link => {
            if (link.hash === "#" + id) {
                link.remove();
            }
        });
    });

    if (removedFeatures.includes(location.hash.substring(1))) {
        location.hash = "overview";
    }

    // Utility functions

    const fmt = (n, digits = 2) =>
        Number(n).toLocaleString("en-IN", {
            minimumFractionDigits: digits,
            maximumFractionDigits: digits
        });

    const text = (id, value) => {
        if ($(id)) {
            $(id).textContent = value;
        }
    };

    function node(tag, value, cls) {
        const el = document.createElement(tag);

        if (value != null) {
            el.textContent = value;
        }

        if (cls) {
            el.className = cls;
        }

        return el;
    }

    function button(label, action, cls) {
        const b = node("button", label, cls);

        b.type = "button";

        b.addEventListener("click", async () => {
            b.disabled = true;

            try {
                await action();
            } catch (e) {
                setActivityError(e.message);
            } finally {
                b.disabled = false;
            }
        });

        return b;
    }

    // Dashboard component styles

    const style = document.createElement("style");

    style.textContent = `

        .cf-data {
            display: grid;
            gap: 12px;
            margin-top: 18px;
            min-width: 0;
        }

        .cf-tools,
        .cf-pair {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-wrap: wrap;
        }

        .cf-pair {
            border-bottom: 1px solid rgba(128,128,128,.24);
            padding: 10px 0;
            justify-content: space-between;
        }

        .cf-data button {
            border: 1px solid rgba(128,128,128,.35);
            border-radius: 8px;
            background: transparent;
            color: inherit;
            padding: 8px 11px;
            cursor: pointer;
            font: inherit;
            font-size: 13px;
            min-height: 36px;
        }

        .cf-data button:hover:not(:disabled) {
            background: rgba(128,128,128,.10);
        }

        .cf-data button:disabled {
            opacity: .45;
            cursor: not-allowed;
        }

        .cf-data input {
            min-width: 0;
            flex: 1;
            border: 1px solid rgba(128,128,128,.35);
            border-radius: 8px;
            background: transparent;
            color: inherit;
            padding: 9px;
            font: inherit;
        }

        .cf-table-wrap {
            overflow-x: auto;
            max-width: 100%;
        }

        .cf-table {
            width: 100%;
            border-collapse: collapse;
            font-size: 13px;
            text-align: left;
            white-space: nowrap;
        }

        .cf-table th,
        .cf-table td {
            padding: 10px 8px;
            border-bottom: 1px solid rgba(128,128,128,.24);
        }

        .cf-note {
            font-size: 13px;
            opacity: .75;
            margin: 0;
        }

        .cf-danger {
            color: #d35d5d !important;
        }

        .cf-extra-panel {
            margin: 24px 0;
            padding: 24px;
            border: 1px solid rgba(128,128,128,.25);
            border-radius: 16px;
            scroll-margin-top: 100px;
        }

        .cf-data select,
        .cf-tools select {
            border: 1px solid rgba(128,128,128,.35);
            border-radius: 8px;
            background: transparent;
            color: inherit;
            padding: 9px;
            font: inherit;
        }

        .cf-data select option,
        .cf-tools select option {
            color: #171717;
            background: white;
        }

        .cf-data label {
            display: grid;
            gap: 5px;
            font-size: 13px;
        }

        .cf-data input[type=checkbox] {
            flex: none;
        }

        .cf-data input[type=number] {
            width: 100%;
        }

        .cf-fields {
            display: grid;
            grid-template-columns:
                repeat(auto-fit, minmax(145px, 1fr));
            gap: 10px;
        }

        .cf-output {
            white-space: pre-wrap;
            overflow-wrap: anywhere;
        }

    `;

    document.head.append(style);

    // Locate dashboard cards

    function findCard(id, title) {
        const heading = [
            ...document.querySelectorAll("h2,h3,h4")
        ].find(x => x.textContent.trim() === title);

        const section = $(id);

        return heading?.parentElement &&
            (!section || section.contains(heading))
            ? heading.parentElement
            : section;
    }

    function mount(id, title) {
        const card = findCard(id, title);

        if (!card) return null;

        const heading = [
            ...card.querySelectorAll("h2,h3,h4")
        ].find(x => x.textContent.trim() === title)
            || node("h3", title);

        const body = node("div", null, "cf-data");

        card.replaceChildren(heading, body);

        return body;
    }

    const pairBody = mount(
        "saved-pairs",
        "Saved currency pairs"
    );

    const historyBody = mount(
        "conversion-history",
        "Conversion history"
    );

    if (pairBody) {
        pairBody.append(
            node("p", "Loading saved pairs...", "cf-note")
        );
    }

    if (historyBody) {
        historyBody.append(
            node("p", "Loading history...", "cf-note")
        );
    }

    function setActivityError(message) {
        if (saveStatus) {
            saveStatus.textContent = message;
        }

        const status = $("cfActivityStatus");

        if (status) {
            status.textContent = message;
        }
    }

    // ==========================================
    // SECURE CLERK API CONNECTION
    // ==========================================

    async function api(path, params = {}, method = "GET") {

        if (!active()) {
            throw new Error("Please sign in again.");
        }

        const token = await window.Clerk.session.getToken();

        if (!token || !active()) {
            throw new Error("Please sign in again.");
        }

        const url = new URL(path, location.origin);
        const form = new URLSearchParams(params);

        const headers = {
            Accept: "application/json",
            Authorization: `Bearer ${token}`
        };

        const options = {
            method,
            headers,
            cache: "no-store",
            credentials: "same-origin"
        };

        if (method === "GET") {
            url.search = form.toString();
        } else {
            headers["Content-Type"] =
                "application/x-www-form-urlencoded";

            options.body = form.toString();
        }

        const response = await fetch(url, options);

        const data = await response.json().catch(() => null);

        if (!active()) {
            throw new Error("Account changed. Please refresh.");
        }

        if (!response.ok) {
            throw new Error(
                data?.error ||
                `Request failed (${response.status})`
            );
        }

        return data;
    }

    // ==========================================
    // DASHBOARD STATISTICS
    // ==========================================

    function updateStat(label, value, note, id) {

        if ($(id)) {
            $(id).textContent = value;
            return;
        }

        const labelNode = [
            ...document.querySelectorAll("#dashboardContent *")
        ].find(e =>
            e.children.length === 0 &&
            e.textContent.trim() === label
        );

        if (!labelNode) return;

        let container = labelNode.parentElement;

        for (
            let i = 0;
            i < 3 && container;
            i++, container = container.parentElement
        ) {

            const leaves = [
                ...container.querySelectorAll("*")
            ].filter(e => !e.children.length);

            const oldNote = leaves.find(e =>
                [
                    "Storage not connected",
                    "History not connected",
                    "Saved to your account",
                    "Recorded conversions"
                ].includes(e.textContent.trim())
            );

            const count = leaves.find(e =>
                e !== labelNode &&
                e !== oldNote &&
                /^(—|–|\d[\d,]*)$/.test(e.textContent.trim())
            );

            if (oldNote && count) {
                count.textContent = value;
                oldNote.textContent = note;
                return;
            }
        }
    }

    // ==========================================
    // SAVED CURRENCY PAIRS
    // ==========================================

    function updateSave() {

        if (!save) return;

        const exists = favorites.some(p =>
            p.from === from.value &&
            p.to === to.value
        );

        save.disabled =
            !storageReady ||
            from.value === to.value ||
            exists;

        save.textContent = exists
            ? "Pair saved"
            : "Save this pair";

        if (saveStatus) {

            saveStatus.textContent = !storageReady
                ? storageError || "Connecting account storage..."
                : exists
                    ? "Saved to your account."
                    : from.value === to.value
                        ? "Choose two different currencies."
                        : "Save this currency pair for later.";
        }
    }

    function renderFavorites() {

        if (!pairBody) return;

        pairBody.replaceChildren();

        if (!favorites.length) {

            pairBody.append(
                node(
                    "p",
                    "No saved pairs yet. Save a pair from the converter.",
                    "cf-note"
                )
            );

            return;
        }

        for (const p of favorites) {

            const row = node("div", null, "cf-pair");
            const actions = node("div", null, "cf-tools");

            const useButton = button("Use pair", async () => {

                for (
                    const [select, code] of [
                        [from, p.from],
                        [to, p.to]
                    ]
                ) {

                    if (
                        ![...select.options].some(
                            o => o.value === code
                        )
                    ) {
                        select.add(new Option(code, code));
                    }

                    select.value = code;
                }

                location.hash = "converter";
                selectionChanged();

            });

            const removeButton = button(
                "Remove",
                async () => {

                    await api(
                        "/api/favorites/remove",
                        {
                            from: p.from,
                            to: p.to
                        },
                        "POST"
                    );

                    await refreshActivity();

                },
                "cf-danger"
            );

            actions.append(useButton, removeButton);

            row.append(
                node("strong", `${p.from} / ${p.to}`),
                actions
            );

            pairBody.append(row);
        }
    }

    // ==========================================
    // CONVERSION HISTORY
    // ==========================================

    let filter = "";

    function filteredHistory() {

        return history.filter(r =>
            `${r.from} ${r.to} ${r.amount} ${r.result} ${r.time}`
                .toLowerCase()
                .includes(filter.toLowerCase())
        );
    }

    // CSV Export

    function exportCsv() {

        const quote = value =>
            '"' + String(value ?? "").replace(/"/g, '""') + '"';

        const rows = [

            ["From", "To", "Amount", "Result", "Rate", "Time"],

            ...filteredHistory().map(r => [
                r.from,
                r.to,
                r.amount,
                r.result,
                r.rate,
                r.time
            ])
        ];

        const csv = rows
            .map(row => row.map(quote).join(","))
            .join("\r\n");

        const blob = new Blob(
            [csv],
            { type: "text/csv;charset=utf-8" }
        );

        const url = URL.createObjectURL(blob);

        const link = node("a");

        link.href = url;
        link.download = "currencyflow-history.csv";

        document.body.append(link);

        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function renderHistory() {

        if (!historyBody) return;

        historyBody.replaceChildren();

        const tools = node("div", null, "cf-tools");

        const search = node("input");

        search.type = "search";
        search.placeholder = "Search recent conversions";
        search.value = filter;

        const wrap = node("div", null, "cf-table-wrap");

        const exportBtn = button("Export CSV", exportCsv);

        const clearBtn = button(
            "Clear history",
            async () => {

                if (
                    !confirm(
                        "Clear all conversion history for your account?"
                    )
                ) return;

                await api(
                    "/api/history/clear",
                    {},
                    "POST"
                );

                await refreshActivity();
            },
            "cf-danger"
        );

        clearBtn.disabled = history.length === 0;

        function drawRows() {

            wrap.replaceChildren();

            const rows = filteredHistory();

            exportBtn.disabled = rows.length === 0;

            if (!rows.length) {

                wrap.append(
                    node(
                        "p",
                        history.length
                            ? "No matching conversions."
                            : "No conversions yet.",
                        "cf-note"
                    )
                );

                return;
            }

            const table = node("table", null, "cf-table");
            const head = node("thead");
            const tr = node("tr");

            for (
                const h of [
                    "Pair",
                    "Amount",
                    "Result",
                    "Rate",
                    "Time"
                ]
            ) {
                tr.append(node("th", h));
            }

            head.append(tr);
            table.append(head);

            const body = node("tbody");

            for (const r of rows) {

                const line = node("tr");

                const values = [
                    `${r.from} → ${r.to}`,
                    `${fmt(r.amount)} ${r.from}`,
                    `${fmt(r.result)} ${r.to}`,
                    fmt(r.rate, 6),
                    String(r.time ?? "").slice(0, 19)
                ];

                values.forEach(value => {
                    line.append(node("td", value));
                });

                body.append(line);
            }

            table.append(body);
            wrap.append(table);
        }

        search.addEventListener("input", () => {

            filter = search.value;
            drawRows();

        });

        tools.append(search, exportBtn, clearBtn);

        const status = node(
            "p",
            "Showing up to 100 recent conversions. CSV exports the filtered list.",
            "cf-note"
        );

        status.id = "cfActivityStatus";

        historyBody.append(tools, wrap, status);

        drawRows();
    }

    // ==========================================
    // REFRESH DATABASE ACTIVITY
    // ==========================================

    async function refreshActivity() {

        const seq = ++activitySeq;

        try {

            const [f, h, s] = await Promise.all([

                api("/api/favorites"),
                api("/api/history"),
                api("/api/stats")

            ]);

            if (seq !== activitySeq || !active()) return;

            favorites = f;
            history = h;

            storageReady = true;
            storageError = "";

            renderFavorites();
            renderHistory();
            updateSave();

            updateStat(
                "Saved currency pairs",
                s.savedPairs,
                "Saved to your account",
                "savedPairsCount"
            );

            updateStat(
                "Total conversions",
                s.totalConversions,
                "Recorded conversions",
                "totalConversionsCount"
            );

        } catch (e) {

            if (seq !== activitySeq || !active()) return;

            storageReady = false;
            storageError = e.message;

            updateSave();
            setActivityError(e.message);

            if (pairBody) {
                pairBody.replaceChildren(
                    node("p", e.message, "cf-note")
                );
            }

            if (historyBody) {
                historyBody.replaceChildren(
                    node("p", e.message, "cf-note")
                );
            }
        }
    }

    // ==========================================
    // CURRENCY CONVERTER
    // ==========================================

    async function convertCurrency() {

        if (busy) return;

        const n = Number(amount.value);
        const f = from.value;
        const t = to.value;

        if (
            !amount.value.trim() ||
            !Number.isFinite(n) ||
            n < 0 ||
            n > 1e12
        ) {

            rate.textContent =
                "Enter an amount between 0 and 1 trillion.";

            return;
        }

        busy = true;

        convert.disabled = true;
        convert.textContent = "Converting...";

        try {

            const d = await api(
                "/api/convert",
                {
                    amount: n,
                    from: f,
                    to: t
                },
                "POST"
            );

            if (
                from.value === f &&
                to.value === t &&
                Number(amount.value) === n
            ) {

                result.textContent =
                    `${fmt(d.result)} ${t}`;

                rate.textContent =
                    `1 ${f} = ${fmt(d.rate, 6)} ${t} · Saved to history`;

            }

            await refreshActivity();

        } catch (e) {

            result.textContent = "—";
            rate.textContent = e.message;

        } finally {

            busy = false;

            convert.disabled = false;
            convert.textContent = "Convert currency";
        }
    }

    // ==========================================
    // ADVANCED EXCHANGE RATE CHART
    // ==========================================

    let chartDays = 30;

    const chartInfo = node("p", "", "cf-note");

    const chartHover = node(
        "p",
        "Move your pointer over the chart to inspect a date.",
        "cf-note"
    );

    function drawChart() {

        if (!canvas) return;

        const c = canvas.getContext("2d");

        if (!c) return;

        const w = canvas.width;
        const h = canvas.height;

        c.clearRect(0, 0, w, h);

        if (points.length < 2) return;

        const dark =
            document.documentElement.dataset.theme === "dark";

        const pad = {
            l: 75,
            r: 20,
            t: 20,
            b: 38
        };

        const cw = w - pad.l - pad.r;
        const ch = h - pad.t - pad.b;

        let lo = Math.min(...points.map(p => p.rate));
        let hi = Math.max(...points.map(p => p.rate));

        const range =
            hi - lo || Math.abs(hi) * 0.01 || 1;

        lo -= range * 0.1;
        hi += range * 0.1;

        const x = i =>
            pad.l + i * cw / (points.length - 1);

        const y = v =>
            pad.t + ch - (v - lo) / (hi - lo) * ch;

        c.font = "12px Segoe UI, Arial";

        c.fillStyle = dark
            ? "#a7a9b0"
            : "#737373";

        c.textAlign = "right";
        c.lineWidth = 1;

        // Chart grid lines

        for (let i = 0; i <= 5; i++) {

            const yy = pad.t + ch * i / 5;

            c.strokeStyle = dark
                ? "#33363d"
                : "#e5e7eb";

            c.setLineDash([4, 4]);

            c.beginPath();
            c.moveTo(pad.l, yy);
            c.lineTo(w - pad.r, yy);
            c.stroke();

            c.fillText(
                (hi - (hi - lo) * i / 5).toPrecision(5),
                pad.l - 9,
                yy + 4
            );
        }

        c.setLineDash([]);

        const path = () =>
            points.forEach((p, i) => {

                if (i === 0) {
                    c.moveTo(x(i), y(p.rate));
                } else {
                    c.lineTo(x(i), y(p.rate));
                }

            });

        // Chart area

        c.beginPath();

        path();

        c.lineTo(
            x(points.length - 1),
            pad.t + ch
        );

        c.lineTo(x(0), pad.t + ch);

        c.closePath();

        const gradient = c.createLinearGradient(
            0, pad.t, 0, h
        );

        gradient.addColorStop(
            0,
            "rgba(81,157,240,.18)"
        );

        gradient.addColorStop(
            1,
            "rgba(81,157,240,0)"
        );

        c.fillStyle = gradient;

        c.fill();

        // Exchange rate line

        c.beginPath();

        path();

        c.strokeStyle = "#519df0";
        c.lineWidth = 2.5;
        c.lineJoin = "round";

        c.stroke();

        // Chart date labels

        c.fillStyle = dark
            ? "#a7a9b0"
            : "#737373";

        c.textAlign = "center";

        const indices = new Set([
            0,
            Math.floor(points.length / 2),
            points.length - 1
        ]);

        for (const i of indices) {

            const d = new Date(points[i].date);

            const label = Number.isNaN(d.getTime())
                ? String(points[i].date)
                : d.toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short"
                });

            c.fillText(
                label,
                x(i),
                h - 10
            );
        }
    }

    // Load historical exchange rates

    async function loadChart() {

        const seq = ++chartSeq;

        const f = from.value;
        const t = to.value;

        text("chartPair", `${f} / ${t}`);

        points = [];

        drawChart();

        chartInfo.textContent = "";

        chartHover.textContent =
            "Move your pointer over the chart to inspect a date.";

        if (f === t) {

            if (summary) {
                summary.textContent =
                    "Choose two different currencies to view trends.";
            }

            return;
        }

        if (summary) {
            summary.textContent =
                "Loading exchange rate history...";
        }

        try {

            const d = await api(
                "/api/chart",
                {
                    from: f,
                    to: t,
                    days: chartDays
                }
            );

            if (seq !== chartSeq) return;

            points = (d.points ?? [])
                .map(p => ({
                    date: p.date ??
                          p.label ??
                          p.timestamp ??
                          "",

                    rate: Number(
                        p.rate ?? p.value ?? p.y
                    )
                }))
                .filter(p => Number.isFinite(p.rate));

            if (
                points.every(p =>
                    /^\d{4}-\d{2}-\d{2}/.test(
                        String(p.date)
                    )
                )
            ) {

                points.sort((a, b) =>
                    String(a.date).localeCompare(
                        String(b.date)
                    )
                );
            }

            if (points.length < 2) {
                throw new Error(
                    "Historical data unavailable."
                );
            }

            drawChart();

            const first = points[0].rate;
            const last = points.at(-1).rate;

            const change = first
                ? 100 * (last - first) / first
                : 0;

            if (summary) {

                summary.textContent =
                    `1 ${f}: ${fmt(first, 4)} → ` +
                    `${fmt(last, 4)} ${t} ` +
                    `(${change >= 0 ? "+" : ""}${change.toFixed(2)}%)`;
            }

            const low = Math.min(
                ...points.map(p => p.rate)
            );

            const high = Math.max(
                ...points.map(p => p.rate)
            );

            chartInfo.textContent =
                `${d.source ?? "Rate provider"} · ` +
                `Low ${fmt(low, 6)} · ` +
                `High ${fmt(high, 6)}`;

        } catch (e) {

            if (seq === chartSeq && summary) {
                summary.textContent = e.message;
            }
        }
    }

    // Chart period selection

    const rangeTools = node(
        "div",
        null,
        "cf-tools"
    );

    const chartCard =
        canvas?.closest("#exchange-history") ||
        canvas?.parentElement;

    const oldRange = chartCard &&
        [...chartCard.querySelectorAll("*")].find(x =>
            !x.children.length &&
            x.textContent.trim() === "30 days"
        );

    if (oldRange) {
        oldRange.hidden = true;
    }

    if (canvas) {

        const range = node("select");

        range.setAttribute(
            "aria-label",
            "Historical chart period"
        );

        for (
            const [days, label] of [
                [7, "7 days"],
                [30, "30 days"],
                [90, "90 days"],
                [365, "1 year"]
            ]
        ) {

            range.add(new Option(label, days));
        }

        range.value = "30";

        range.addEventListener("change", () => {

            chartDays = Number(range.value);

            loadChart();

        });

        rangeTools.append(range);

        canvas.before(rangeTools);
        canvas.after(chartInfo, chartHover);

        // Chart hover information

        canvas.addEventListener("pointermove", e => {

            if (points.length < 2) return;

            const rect =
                canvas.getBoundingClientRect();

            if (!rect.width) return;

            const x =
                (e.clientX - rect.left) *
                canvas.width / rect.width;

            const i = Math.max(
                0,
                Math.min(
                    points.length - 1,
                    Math.round(
                        (x - 75) /
                        (canvas.width - 95) *
                        (points.length - 1)
                    )
                )
            );

            chartHover.textContent =
                `${points[i].date}: ` +
                `1 ${from.value} = ` +
                `${fmt(points[i].rate, 6)} ${to.value}`;

        });

        canvas.addEventListener("pointerleave", () => {

            chartHover.textContent =
                "Move your pointer over the chart to inspect a date.";

        });
    }

    // ==========================================
    // CONVERTER EVENT LISTENERS
    // ==========================================

    function selectionChanged() {

        result.textContent = "—";

        rate.textContent =
            "Click Convert currency to calculate and save.";

        updateSave();
        loadChart();
    }

    convert.addEventListener("click", e => {

        e.preventDefault();

        convertCurrency();

    });

    amount.addEventListener("keydown", e => {

        if (e.key === "Enter") {

            e.preventDefault();

            convertCurrency();
        }

    });

    amount.addEventListener("input", () => {

        result.textContent = "—";

        rate.textContent =
            "Click Convert currency to calculate and save.";

    });

    from.addEventListener(
        "change",
        selectionChanged
    );

    to.addEventListener(
        "change",
        selectionChanged
    );

    // Swap currencies

    $("swapBtn")?.addEventListener("click", e => {

        e.preventDefault();

        const previous = from.value;

        from.value = to.value;
        to.value = previous;

        selectionChanged();

    });

    // Save currency pair

    save?.addEventListener("click", async e => {

        e.preventDefault();

        save.disabled = true;

        try {

            await api(
                "/api/favorites/add",
                {
                    from: from.value,
                    to: to.value
                },
                "POST"
            );

            await refreshActivity();

        } catch (error) {

            updateSave();

            setActivityError(error.message);

        }
    });

    // ==========================================
    // RATE ALERTS
    // ==========================================

    function panel(id, title) {

        let section = $(id);

        if (section) {

            const heading = [
                ...section.querySelectorAll("h2,h3,h4")
            ].find(x =>
                x.textContent.trim().toLowerCase() ===
                title.toLowerCase()
            );

            const body = node("div", null, "cf-data");

            if (heading) {

                heading.parentElement.replaceChildren(
                    heading,
                    body
                );

            } else {

                section.replaceChildren(
                    node("h3", title),
                    body
                );
            }

            return body;
        }

        const host = $("dashboardContent");

        if (!host) return null;

        section = node(
            "section",
            null,
            "cf-extra-panel"
        );

        section.id = id;

        section.append(node("h2", title));

        const body = node("div", null, "cf-data");

        section.append(body);

        const anchor = $("account-settings");

        if (anchor?.parentElement) {
            anchor.before(section);
        } else {
            host.append(section);
        }

        return body;
    }

    function field(label, control) {

        const l = node("label", label);

        l.append(control);

        return l;
    }

    function numeric(value, min = 0) {

        const n = node("input");

        n.type = "number";
        n.min = String(min);
        n.step = "any";
        n.value = String(value);

        return n;
    }

    function currency(current) {

        const s = node("select");

        for (const o of from.options) {

            s.add(
                new Option(
                    o.textContent,
                    o.value
                )
            );
        }

        s.value = current;

        return s;
    }

    function num(el) {

        const n = Number(el.value);

        if (
            !el.value.trim() ||
            !Number.isFinite(n) ||
            n < 0 ||
            n > 1e12
        ) {

            throw new Error(
                "Enter a valid non-negative number up to 1 trillion."
            );
        }

        return n;
    }

    const alertsBody = panel(
        "rate-alerts",
        "Rate alerts"
    );

    let alertTimer;

    if (alertsBody) {

        const fields = node(
            "div",
            null,
            "cf-fields"
        );

        const af = currency(from.value);
        const at = currency(to.value);

        const target = numeric(1);

        const direction = node("select");

        direction.add(
            new Option("At or above", "ABOVE")
        );

        direction.add(
            new Option("At or below", "BELOW")
        );

        fields.append(

            field("From", af),

            field("To", at),

            field("Target rate (per 1 unit)", target),

            field("Condition", direction)

        );

        // Optional email notification

        const email = node("input");

        email.type = "checkbox";
        email.disabled = true;

        const emailLabel = node("label");

        emailLabel.style.display = "flex";
        emailLabel.style.alignItems = "center";

        emailLabel.append(

            email,

            node(
                "span",
                "Email my verified Clerk address (optional)"
            )

        );

        const note = node(
            "p",
            "Reference-rate alerts are checked by the server about every five minutes. Rates may update only daily.",
            "cf-note"
        );

        const status = node("p", "", "cf-note");

        const list = node(
            "div",
            null,
            "cf-data"
        );

        // Retrieve saved alerts

        async function refreshAlerts() {

            try {

                const d = await api("/api/alerts");

                email.disabled = !d.emailConfigured;

                if (email.disabled) {
                    email.checked = false;
                }

                status.textContent = d.emailConfigured
                    ? "Email is configured."
                    : "Email not configured; in-app alerts still work.";

                list.replaceChildren();

                if (!d.alerts.length) {

                    list.append(
                        node(
                            "p",
                            "No alerts yet.",
                            "cf-note"
                        )
                    );
                }

                for (const a of d.alerts) {

                    const row = node(
                        "div",
                        null,
                        "cf-pair"
                    );

                    const desc = node("div");

                    const condition =
                        a.direction === "ABOVE"
                            ? "≥"
                            : "≤";

                    desc.append(

                        node(
                            "strong",
                            `${a.from} / ${a.to} · ${condition} ${a.target}`
                        ),

                        node(
                            "p",

                            `${a.status}` +

                            (
                                a.observed == null
                                    ? ""
                                    : ` · ${fmt(a.observed, 6)} on ${a.date}`
                            ) +

                            ` · Email: ${a.emailStatus}`,

                            "cf-note"
                        )

                    );

                    const removeButton = button(

                        "Remove",

                        async () => {

                            try {

                                await api(
                                    "/api/alerts/remove",
                                    { id: a.id },
                                    "POST"
                                );

                                await refreshAlerts();

                            } catch (e) {

                                status.textContent =
                                    e.message;
                            }

                        },

                        "cf-danger"
                    );

                    row.append(
                        desc,
                        removeButton
                    );

                    list.append(row);
                }

            } catch (e) {

                status.textContent = e.message;
            }
        }

        // Create a new rate alert

        const createAlert = button(

            "Create alert",

            async () => {

                try {

                    const n = num(target);

                    if (
                        n <= 0 ||
                        af.value === at.value
                    ) {

                        throw new Error(
                            "Choose different currencies and a positive target."
                        );
                    }

                    await api(

                        "/api/alerts/add",

                        {
                            from: af.value,
                            to: at.value,
                            target: n,
                            direction: direction.value,
                            email: email.checked
                        },

                        "POST"
                    );

                    await refreshAlerts();

                } catch (e) {

                    status.textContent = e.message;
                }
            }

        );

        alertsBody.append(

            note,

            fields,

            emailLabel,

            createAlert,

            status,

            list

        );

        refreshAlerts();

        // Refresh alert status every 30 seconds

        alertTimer = setInterval(() => {

            if (active() && !document.hidden) {

                refreshAlerts();

            }

        }, 30000);
    }

    // ==========================================
    // LIGHT AND DARK MODE SUPPORT
    // ==========================================

    new MutationObserver(drawChart).observe(

        document.documentElement,

        {
            attributes: true,
            attributeFilter: ["data-theme"]
        }

    );

    // ==========================================
    // AUTHENTICATION SESSION MONITORING
    // ==========================================

    window.Clerk?.addListener?.(() => {

        if (!active()) {

            clearInterval(alertTimer);

            if (pairBody) {
                pairBody.replaceChildren();
            }

            if (historyBody) {
                historyBody.replaceChildren();
            }

            if (alertsBody) {
                alertsBody.replaceChildren();
            }

            location.reload();
        }

    });

    // ==========================================
    // INITIALIZE DASHBOARD
    // ==========================================

    updateSave();

    refreshActivity();

    loadChart();

    if (saveStatus) {

        const retry = button(
            "Retry storage",
            refreshActivity
        );

        saveStatus.after(retry);

    }

    console.info(
        "CurrencyFlow core dashboard features loaded successfully."
    );

})();
