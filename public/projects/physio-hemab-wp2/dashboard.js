(() => {
  "use strict";

  const FACILITIES = [
    "War Memorial Hospital",
    "Paga District Hospital",
    "Pungu Central",
    "Martyrs of Uganda Health Centre, Sirigu"
  ];

  const COLORS = {
    navy: "#17324D",
    blue: "#2F6F9F",
    teal: "#16867A",
    green: "#2E7D5B",
    amber: "#C58A1B",
    red: "#C94B4B",
    slate: "#7C8D9C",
    grid: "#E6EDF2"
  };

  const state = {
    data: null,
    section: "overview",
    filters: {
      facility: "",
      collector: "",
      dateFrom: "",
      dateTo: ""
    },
    returnWindowDays: null,
    charts: new Map(),
    refreshEndpoint: "",
    refreshState: {},
    refreshInProgress: false,
    refreshCooldownUntil: 0,
    refreshCooldownTimer: null,
    refreshStartedAt: 0,
    refreshElapsedTimer: null
  };

  const els = {
    loading: document.getElementById("loadingOverlay"),
    errorPanel: document.getElementById("errorPanel"),
    errorMessage: document.getElementById("errorMessage"),
    liveStatus: document.getElementById("liveStatus"),
    refreshButton: document.getElementById("refreshDashboardBtn"),
    refreshStatusMessage: document.getElementById("refreshStatusMessage"),
    refreshProgressOverlay: document.getElementById("refreshProgressOverlay"),
    refreshProgressTitle: document.getElementById("refreshProgressTitle"),
    refreshProgressMessage: document.getElementById("refreshProgressMessage"),
    refreshProgressStage: document.getElementById("refreshProgressStage"),
    refreshProgressElapsed: document.getElementById("refreshProgressElapsed"),
    dataCurrentTo: document.getElementById("dataCurrentTo"),
    mainStatus: document.getElementById("mainSourceStatus"),
    devicesStatus: document.getElementById("devicesSourceStatus"),
    activeFilterSummary: document.getElementById("activeFilterSummary"),
    activeFilterBarStatus: document.getElementById("activeFilterBarStatus"),
    activeFilterChipList: document.getElementById("activeFilterChipList"),
    clearAllActiveFiltersBtn: document.getElementById("clearAllActiveFiltersBtn"),
    facilityFilter: document.getElementById("facilityFilter"),
    collectorFilter: document.getElementById("collectorFilter"),
    dateFromFilter: document.getElementById("dateFromFilter"),
    dateToFilter: document.getElementById("dateToFilter"),
    returnWindowFilter: document.getElementById("returnWindowFilter")
  };

  function currentUserRole() {
    try {
      return String(window.parent?.currentUserProfile?.role || "").trim();
    } catch (error) {
      return "";
    }
  }

  function isAdminUser() {
    return ["administrator", "developer"].includes(currentUserRole());
  }

  function currentUserAssignedProjects() {
    try {
      const assigned = window.parent?.currentUserProfile?.assignedProjects;
      return Array.isArray(assigned)
        ? assigned.map((code) => String(code || "").trim().toLowerCase())
        : [];
    } catch (error) {
      return [];
    }
  }

  function canRefreshData() {
    return currentUserAssignedProjects().includes("physio-hemab-wp2");
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function number(value, decimals = 0) {
    if (value === null || value === undefined || value === "") return "—";
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return "—";
    return parsed.toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function percent(numerator, denominator, decimals = 1) {
    const n = Number(numerator);
    const d = Number(denominator);
    if (!Number.isFinite(n) || !Number.isFinite(d) || d <= 0) return 0;
    return (100 * n) / d;
  }

  function interviewRate(numerator, denominator) {
    return denominator > 0 ? `${number(percent(numerator, denominator), 1)}%` : "Unavailable";
  }

  function formatDate(value, includeTime = false) {
    if (!value) return "—";
    const date = new Date(includeTime ? value : `${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      ...(includeTime ? { hour: "2-digit", minute: "2-digit" } : {}),
      timeZone: "Europe/London"
    }).format(date);
  }

  function dateInRange(value) {
    if (!value) return !state.filters.dateFrom && !state.filters.dateTo;
    if (state.filters.dateFrom && value < state.filters.dateFrom) return false;
    if (state.filters.dateTo && value > state.filters.dateTo) return false;
    return true;
  }

  function participantMatches(row) {
    if (state.filters.facility && row.facility !== state.filters.facility) return false;
    if (state.filters.collector && row.dataCollector !== state.filters.collector) return false;
    return dateInRange(row.enrollmentDate);
  }

  function diaryMatches(row) {
    if (state.filters.facility && row.facility !== state.filters.facility) return false;
    if (state.filters.collector && row.dataCollector !== state.filters.collector) return false;
    return dateInRange(row.diaryDate);
  }

  function currentDeviceFacility(row) {
    return row.currentStatus === "Returned" ? row.latestReturnFacility || "" : row.latestFacility || "";
  }

  function deviceMatches(row) {
    const returned = row.currentStatus === "Returned";
    const facility = currentDeviceFacility(row);
    const collector = (returned ? row.latestReturnCollector : row.latestDistributionCollector) || "Unassigned";
    const date = returned ? row.latestReturnDate : row.latestDistributionDate;
    if (state.filters.facility && facility !== state.filters.facility) return false;
    if (state.filters.collector && collector !== state.filters.collector) return false;
    return dateInRange(date);
  }

  function filteredParticipants() {
    return (state.data?.participants || []).filter(participantMatches);
  }

  function filteredDiaries() {
    return (state.data?.activityDiaries || []).filter(diaryMatches);
  }

  function filteredDeviceSets() {
    return (state.data?.deviceSets || []).filter(deviceMatches);
  }

  function deviceEventMatches(row, facility, date) {
    if (state.filters.facility && facility !== state.filters.facility) return false;
    if (state.filters.collector && (row.dataCollector || "Unassigned") !== state.filters.collector) return false;
    return dateInRange(date);
  }

  function filteredDistributions() {
    return (state.data?.deviceDistributions || []).filter(row => deviceEventMatches(row, row.facility, row.distributionDate));
  }

  function filteredReturns() {
    return (state.data?.deviceReturns || []).filter(row => deviceEventMatches(row, row.returnFacility, row.returnDate));
  }

  function incompleteReturn(row) {
    return row.returnCompletenessStatus === "Incomplete";
  }

  function componentRows() {
    return filteredReturns().filter(row => row.componentsReturned != null && row.componentsReturned !== "" &&
      Number.isFinite(Number(row.componentsReturned)) && Number(row.componentsExpected) > 0);
  }

  function unique(values) {
    return [...new Set(values.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b)));
  }

  function countBy(rows, key) {
    const result = new Map();
    rows.forEach((row) => {
      const value = row[key] || "Unassigned";
      result.set(value, (result.get(value) || 0) + 1);
    });
    return result;
  }

  function sumBy(rows, key) {
    return rows.reduce((sum, row) => {
      const value = Number(row[key]);
      return sum + (Number.isFinite(value) ? value : 0);
    }, 0);
  }

  function average(values) {
    const valid = values.filter(v => v !== null && v !== undefined && v !== "").map(Number).filter(Number.isFinite);
    if (!valid.length) return null;
    return valid.reduce((a, b) => a + b, 0) / valid.length;
  }

  function weekStartMonday(dateString) {
    if (!dateString) return "";
    const ms = Date.parse(`${dateString}T00:00:00Z`);
    if (!Number.isFinite(ms)) return "";

    const date = new Date(ms);
    const day = date.getUTCDay();
    const diff = day === 0 ? -6 : 1 - day;
    date.setUTCDate(date.getUTCDate() + diff);
    return date.toISOString().slice(0, 10);
  }

  function weeklyCounts(rows, dateField) {
    const map = new Map();

    rows.forEach((row) => {
      const week = weekStartMonday(row[dateField]);
      if (!week) return;
      map.set(week, (map.get(week) || 0) + 1);
    });

    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([weekStart, count]) => ({ weekStart, count }));
  }

  const KPI_DETAIL_KEYS = {
    "Participants Enrolled": "participants", "Participants in Filtered View": "participants",
    "Enrollment Forms Complete": "enrollment", "Enrollment Complete": "enrollment",
    "Maternal Records Complete": "maternal", "Physical Exams Complete": "crf",
    "Activity Diaries Complete": "diaryComplete", "Completion": "diaryComplete",
    "Incomplete Recorded Diaries": "diaryIncomplete",
    "On-Time Interviews": "sameDay", "Same-Day Interviews": "sameDay", "Delayed Interviews": "delayed",
    "Avg Call Attempts": "calls", "Avg Delay": "delay", "Max Delay": "maxDelay",
    "Returned Device Sets": "returns", "Complete Returns": "completeReturns",
    "Incomplete Returns": "incompleteReturns", "Component Completeness": "components",
    "Overdue Devices": "overdue", "Collector Attribution Gaps": "unassigned"
  };

  function kpiDetailData(key) {
    const participants = filteredParticipants();
    const diaries = filteredDiaries();
    const returns = filteredReturns();
    const yesNo = value => value === true ? "Complete" : "Not complete";
    const participantTable = rows => ({
      unit: "participant records",
      headers: ["Study ID", "Facility", "Data collector", "Enrolled", "Enrollment", "Maternal record", "CRF"],
      rows: rows.map(r => [r.studyId, r.facility, r.dataCollector, r.enrollmentDate, yesNo(r.enrollmentComplete), yesNo(r.maternalRecordComplete), yesNo(r.physicalExamComplete)])
    });
    const diaryTable = rows => ({
      unit: "activity diary records",
      headers: ["Study ID", "Facility", "Data collector", "Instance", "Diary date", "Interview type", "Same day", "Interview date", "Delay (days)", "Call attempts", "Form status"],
      rows: rows.map(r => [r.studyId, r.facility, r.dataCollector, r.diaryInstance, r.diaryDate, r.interviewType, r.sameDayInterview, r.interviewDate, r.delayDays, r.callsMade ?? r.callAttemptLabel, yesNo(r.diaryComplete)])
    });
    const returnTable = rows => ({
      unit: "return events",
      headers: ["REDCap record", "Instance", "Device set", "Return date", "Return facility", "Data collector", "Return completeness", "Components returned", "Expected components", "Missing components", "Form status"],
      rows: rows.map(r => [r.redcapRecordId, r.returnInstance, r.deviceSet, r.returnDate, r.returnFacility, r.dataCollector, r.returnCompletenessStatus, r.componentsReturned, r.componentsExpected, r.missingComponents, yesNo(r.formComplete)])
    });
    const numeric = value => value != null && value !== "" && Number.isFinite(Number(value));
    switch (key) {
      case "participants": return participantTable(participants);
      case "enrollment": return participantTable(participants.filter(r => r.enrollmentComplete));
      case "maternal": return participantTable(participants.filter(r => r.maternalRecordComplete));
      case "crf": return participantTable(participants.filter(r => r.physicalExamComplete));
      case "unassigned": return participantTable(participants.filter(r => !r.dataCollector || r.dataCollector === "Unassigned"));
      case "diaryComplete": return diaryTable(diaries.filter(r => r.diaryComplete));
      case "diaryIncomplete": return diaryTable(diaries.filter(r => !r.diaryComplete));
      case "sameDay": return diaryTable(diaries.filter(r => r.sameDayInterview === "Yes"));
      case "delayed": return diaryTable(diaries.filter(r => r.sameDayInterview === "No"));
      case "calls": return diaryTable(diaries.filter(r => numeric(r.callsMade)));
      case "delay": return diaryTable(diaries.filter(r => numeric(r.delayDays)));
      case "maxDelay": {
        const valid = diaries.filter(r => numeric(r.delayDays));
        const max = Math.max(0, ...valid.map(r => Number(r.delayDays)));
        return diaryTable(valid.filter(r => Number(r.delayDays) === max));
      }
      case "returns": return returnTable(returns);
      case "completeReturns": return returnTable(returns.filter(r => r.returnCompletenessStatus === "Complete"));
      case "incompleteReturns": return returnTable(returns.filter(incompleteReturn));
      case "components": return returnTable(componentRows());
      case "overdue": return {
        unit: "current device sets",
        headers: ["Device set", "Distribution record", "Study ID", "Facility", "Data collector", "Distributed", "Due date", "Status"],
        rows: filteredDeviceSets().filter(r => deviceStatusWithWindow(r, state.returnWindowDays).isOverdue).map(r => [
          r.deviceSet, r.latestDistributionRecordId, r.latestStudyId, currentDeviceFacility(r), r.latestDistributionCollector,
          r.latestDistributionDate, deviceStatusWithWindow(r, state.returnWindowDays).expectedReturnDate, "Overdue"
        ])
      };
      default: return null;
    }
  }

  let detailState = null;
  const detailDialog = document.getElementById("kpiDetailsDialog");
  const detailSearch = document.getElementById("kpiDetailsSearch");

  function positionKpiDetails() {
    if (!detailDialog) return;
    let top = 0;
    let height = window.innerHeight;
    try {
      if (window.frameElement) {
        const rect = window.frameElement.getBoundingClientRect();
        top = Math.max(0, -rect.top);
        height = Math.max(0, Math.min(rect.bottom, window.parent.innerHeight) - Math.max(rect.top, 0));
      }
    } catch (_) { /* Standalone dashboard. */ }
    detailDialog.style.setProperty("--detail-top", (top + 12) + "px");
    detailDialog.style.setProperty("--detail-height", Math.max(120, height - 24) + "px");
  }

  function renderKpiDetails() {
    if (!detailState) return;
    const { data, pageSize } = detailState;
    const query = String(detailSearch.value || "").trim().toLowerCase();
    let rows = data.rows.filter(row => !query || row.some(cell => String(cell ?? "").toLowerCase().includes(query)));
    if (detailState.sort >= 0) {
      const col = detailState.sort;
      rows = [...rows].sort((a, b) => detailState.direction * String(a[col] ?? "").localeCompare(String(b[col] ?? ""), undefined, { numeric: true }));
    }
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    detailState.page = Math.min(Math.max(0, detailState.page), pages - 1);
    const first = detailState.page * pageSize;
    const visible = rows.slice(first, first + pageSize);
    document.getElementById("kpiDetailsCount").textContent =
      number(rows.length) + " of " + number(data.rows.length) + " " + data.unit + (query ? " match search" : "");
    const area = document.getElementById("kpiDetailsTable");
    area.innerHTML = visible.length ? '<table class="data-table"><thead><tr>' +
      data.headers.map((label, index) => '<th scope="col" aria-sort="' + (detailState.sort === index ? (detailState.direction === 1 ? "ascending" : "descending") : "none") + '"><button type="button" data-detail-sort="' + index + '">' + escapeHtml(label) + (detailState.sort === index ? (detailState.direction === 1 ? " ↑" : " ↓") : "") + '</button></th>').join("") +
      '</tr></thead><tbody>' + visible.map(row => '<tr>' + row.map(cell => '<td>' + escapeHtml(cell == null || cell === "" ? "—" : cell) + '</td>').join("") + '</tr>').join("") + '</tbody></table>'
      : emptyState(query ? "No records match your search." : "No records match the current dashboard filters.");
    document.getElementById("kpiDetailsPage").textContent = "Page " + (detailState.page + 1) + " of " + pages;
    document.getElementById("kpiDetailsPrevious").disabled = detailState.page === 0;
    document.getElementById("kpiDetailsNext").disabled = detailState.page + 1 >= pages;
  }

  function closeKpiDetails() {
    if (detailDialog?.open) detailDialog.close();
  }

  function openKpiDetails(button) {
    if (!state.data || !detailDialog) return;
    const data = kpiDetailData(button.dataset.kpiDetails);
    if (!data) return;
    detailState = { data, page: 0, pageSize: 25, sort: -1, direction: 1, trigger: button };
    document.getElementById("kpiDetailsTitle").textContent = button.dataset.kpiTitle;
    document.getElementById("kpiDetailsContext").textContent =
      "Dashboard value: " + button.dataset.kpiValue + " · " + (els.activeFilterSummary.textContent || "No filters") +
      (button.dataset.kpiDetails === "diaryComplete" && button.dataset.kpiTitle === "Completion" ? " · Completed records (numerator)" : "") +
      (button.dataset.kpiDetails === "overdue" ? " · Return window: " + state.returnWindowDays + " days" : "");
    detailSearch.value = "";
    positionKpiDetails();
    detailDialog.showModal();
    positionKpiDetails();
    renderKpiDetails();
    detailSearch.focus({ preventScroll: true });
  }

  document.addEventListener("click", event => {
    const button = event.target.closest("[data-kpi-details]");
    if (button) openKpiDetails(button);
    const sort = event.target.closest("[data-detail-sort]");
    if (sort && detailState) {
      const col = Number(sort.dataset.detailSort);
      detailState.direction = detailState.sort === col ? -detailState.direction : 1;
      detailState.sort = col;
      detailState.page = 0;
      renderKpiDetails();
      detailDialog.querySelector('[data-detail-sort="' + col + '"]')?.focus({ preventScroll: true });
    }
  });
  detailSearch.addEventListener("input", () => { if (detailState) { detailState.page = 0; renderKpiDetails(); } });
  document.getElementById("kpiDetailsExport").addEventListener("click", () => {
    if (!detailState) return;
    const query = String(detailSearch.value || "").trim().toLowerCase();
    const rows = detailState.data.rows.filter(row => !query || row.some(cell => String(cell ?? "").toLowerCase().includes(query)));
    if (detailState.sort >= 0) rows.sort((a, b) => detailState.direction * String(a[detailState.sort] ?? "").localeCompare(String(b[detailState.sort] ?? ""), undefined, { numeric: true }));
    downloadCsv(detailState.data.headers, rows, "wp2-indicator-records");
  });
  document.getElementById("kpiDetailsClose").addEventListener("click", closeKpiDetails);
  document.getElementById("kpiDetailsPrevious").addEventListener("click", () => { if (detailState) { detailState.page--; renderKpiDetails(); } });
  document.getElementById("kpiDetailsNext").addEventListener("click", () => { if (detailState) { detailState.page++; renderKpiDetails(); } });
  detailDialog.addEventListener("close", () => { if (detailDialog.open) return; const trigger = detailState?.trigger; detailState = null; document.getElementById("kpiDetailsTable").replaceChildren(); if (trigger?.isConnected) trigger.focus({ preventScroll: true }); });
  window.addEventListener("resize", positionKpiDetails);
  try {
    if (window.parent !== window) {
      window.parent.addEventListener("scroll", positionKpiDetails, { passive: true });
      window.parent.addEventListener("resize", positionKpiDetails);
      window.addEventListener("pagehide", () => {
        window.parent.removeEventListener("scroll", positionKpiDetails);
        window.parent.removeEventListener("resize", positionKpiDetails);
      }, { once: true });
    }
  } catch (_) {}

  function kpiCard(label, value, tone = "info", note = "") {
    const key = Object.prototype.hasOwnProperty.call(KPI_DETAIL_KEYS, label) ? KPI_DETAIL_KEYS[label] : null;
    const tag = key ? "button" : "article";
    const attributes = key ? `type="button" data-kpi-details="${escapeHtml(key)}" data-kpi-title="${escapeHtml(label)}" data-kpi-value="${escapeHtml(value)}" aria-haspopup="dialog" aria-label="${escapeHtml(label + ": " + value + ". View matching records")}"` : "";
    return `
      <${tag} class="kpi-card ${tone}${key ? " kpi-drilldown" : ""}" ${attributes}>
        <span class="kpi-label">${escapeHtml(label)}</span>
        <strong class="kpi-value">${escapeHtml(value)}</strong>
        ${note ? `<span class="kpi-note">${escapeHtml(note)}</span>` : ""}
        ${key ? `<span class="kpi-detail-affordance" aria-hidden="true">View records ↗</span>` : ""}
      </${tag}>
    `;
  }

  function panel(title, content, span = 6, className = "", help = "") {
    return `
      <article class="panel span-${span} ${className}">
        <div class="panel-title-row">
          <h3>${escapeHtml(title)}</h3>
          ${help ? `<details class="chart-info"><summary aria-label="About ${escapeHtml(title)}" title="About this chart">i</summary><div class="chart-info-content"><p>${escapeHtml(help)}</p><button type="button" class="btn btn-secondary" data-close-chart-info>Close</button></div></details>` : ""}
        </div>
        ${content}
      </article>
    `;
  }

  document.addEventListener("click", event => {
    document.querySelectorAll(".chart-info[open]").forEach(info => {
      if (!info.contains(event.target) || event.target.closest("[data-close-chart-info]")) {
        info.removeAttribute("open");
        if (info.contains(event.target)) info.querySelector("summary").focus({ preventScroll: true });
      }
    });
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    document.querySelectorAll(".chart-info[open]").forEach(info => {
      info.removeAttribute("open");
      info.querySelector("summary").focus({ preventScroll: true });
    });
  });

  function emptyState(message) {
    return `<div class="empty-state">${escapeHtml(message)}</div>`;
  }

  function table(headers, rows, rowAttributes = [], maxRows = 250) {
    if (!rows.length) return emptyState(Object.values(state.filters).some(Boolean) ? "No records match these filters. Clear all filters to broaden the results." : "No records have been published for this table yet. Check Sync Status for source availability.");

    const visibleRows = rows;
    const visibleAttributes = rowAttributes;
    const truncated = rows.length > visibleRows.length;

    return `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr>
          </thead>
          <tbody>
            ${visibleRows.map((cells, i) => {
              const attrs = visibleAttributes[i] || "";
              return `<tr ${attrs}>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
      ${truncated ? `
        <div class="table-note">
          Showing the first ${visibleRows.length.toLocaleString()} of ${rows.length.toLocaleString()} rows.
          Use the dashboard filters to narrow the operational view.
        </div>
      ` : ""}
    `;
  }

  function severityChip(severity) {
    const safe = String(severity || "Medium").toLowerCase();
    return `<span class="severity-chip severity-${safe}">${escapeHtml(severity)}</span>`;
  }

  function statusChip(status) {
    const normalized = String(status || "").toLowerCase();
    let className = "status-neutral";
    if (["success", "returned", "complete", "current"].includes(normalized)) className = "status-success";
    if (["distributed", "due today", "within return window", "warning"].includes(normalized)) className = "status-warning";
    if (["error", "overdue", "incomplete"].includes(normalized)) className = "status-error";
    return `<span class="status-chip ${className}">${escapeHtml(status || "Unknown")}</span>`;
  }

  function chartCanvas(id, short = false) {
    return `<div class="chart-wrap ${short ? "chart-short" : ""}"><canvas id="${id}"></canvas></div>`;
  }

  function destroyChart(id) {
    const chart = state.charts.get(id);
    if (chart) {
      chart.destroy();
      state.charts.delete(id);
    }
  }

  function buildChart(id, config, clickHandler = null) {
    destroyChart(id);
    const canvas = document.getElementById(id);
    if (!canvas || typeof Chart === "undefined") return;

    const options = config.options || {};
    options.responsive = true;
    options.maintainAspectRatio = false;
    options.animation = false;
    options.plugins = {
      legend: {
        display: config.data.datasets.length > 1,
        position: "top",
        labels: {
          boxWidth: 10,
          boxHeight: 10,
          color: "#637789",
          font: { size: 10 }
        }
      },
      tooltip: { enabled: true },
      ...(options.plugins || {})
    };
    options.scales = {
      x: {
        grid: { display: false },
        ticks: { color: "#637789", font: { size: 10 } }
      },
      y: {
        beginAtZero: true,
        grid: { color: COLORS.grid },
        ticks: { precision: 0, color: "#637789", font: { size: 10 } }
      },
      ...(options.scales || {})
    };
    if (options.indexAxis === "y") {
      options.scales.y.ticks.callback = function(value) {
        const words = String(this.getLabelForValue(value)).split(" ");
        const lines = [""];
        words.forEach(word => {
          if ((lines[lines.length - 1] + " " + word).trim().length > 20) lines.push(word);
          else lines[lines.length - 1] = (lines[lines.length - 1] + " " + word).trim();
        });
        return lines;
      };
    }

    if (clickHandler) {
      options.onHover = (event, elements) => {
        const target = event?.native?.target;
        if (target?.style) {
          target.style.cursor = elements.length ? "pointer" : "default";
        }
      };

      // Do not use Chart.js options.onClick here. The chart is re-rendered
      // immediately after a filter change, and a native canvas click handler
      // gives us one deterministic toggle action per user click.
      delete options.onClick;
    }

    const chart = new Chart(canvas, { ...config, options });

    if (clickHandler) {
      canvas.addEventListener("click", (event) => {
        let elements = chart.getElementsAtEventForMode(
          event,
          "nearest",
          { intersect: true },
          true
        );

        // Horizontal bars can be quite thin after filtering. If the pointer
        // is in the category row but misses the painted rectangle by a few
        // pixels, resolve the nearest category on that axis.
        if (!elements.length) {
          const axis = chart.options.indexAxis === "y" ? "y" : "x";
          elements = chart.getElementsAtEventForMode(
            event,
            "nearest",
            { intersect: false, axis },
            true
          );
        }

        if (!elements.length) return;

        const index = elements[0].index;
        const label = chart.data.labels?.[index];
        if (label === undefined || label === null) return;

        clickHandler(String(label), index);
      });
    }

    state.charts.set(id, chart);
  }

  function normalizeFilterValue(value) {
    return String(value ?? "").trim();
  }

  function sameFilterValue(left, right) {
    return normalizeFilterValue(left).localeCompare(
      normalizeFilterValue(right),
      undefined,
      { sensitivity: "base" }
    ) === 0;
  }

  function syncFilterControls() {
    els.facilityFilter.value = state.filters.facility;
    els.collectorFilter.value = state.filters.collector;
    els.dateFromFilter.value = state.filters.dateFrom;
    els.dateToFilter.value = state.filters.dateTo;
    els.dateFromFilter.max = state.filters.dateTo || "";
    els.dateToFilter.min = state.filters.dateFrom || "";
    if (state.returnWindowDays != null) els.returnWindowFilter.value = String(state.returnWindowDays);
  }

  function setDimensionFilter(dimension, value, { toggle = false } = {}) {
    const nextValue = normalizeFilterValue(value);
    const currentValue = normalizeFilterValue(state.filters[dimension]);
    if ((dimension === "dateFrom" && nextValue && state.filters.dateTo && nextValue > state.filters.dateTo) ||
        (dimension === "dateTo" && nextValue && state.filters.dateFrom && nextValue < state.filters.dateFrom)) {
      syncFilterControls();
      showDashboardToast("warning", "Check date range", "From date must be on or before To date.");
      return;
    }

    state.filters[dimension] =
      toggle && nextValue && sameFilterValue(currentValue, nextValue)
        ? ""
        : nextValue;

    syncFilterControls();
    renderActiveFilterSummary();
    renderCurrentSection();
  }

  function setFacilityFilter(value) {
    setDimensionFilter("facility", value, { toggle: true });
  }

  function setCollectorFilter(value) {
    setDimensionFilter("collector", value, { toggle: true });
  }

  function defaultReturnWindowDays() {
    const options = state.data?.config?.returnWindowOptions || [1, 2, 3, 5, 7, 10, 14];
    const configured = Number(state.data?.config?.returnWindowDays);
    return configured > 0 ? configured : options.map(Number).includes(3) ? 3 : Number(options[0]) || 3;
  }

  function clearSingleFilter(dimension) {
    if (dimension === "returnWindow") state.returnWindowDays = defaultReturnWindowDays();
    else {
      if (!Object.prototype.hasOwnProperty.call(state.filters, dimension)) return;
      state.filters[dimension] = "";
    }
    syncFilterControls();
    renderActiveFilterSummary();
    renderCurrentSection();
  }

  function renderActiveFilterSummary() {
    const chips = [];

    if (state.filters.facility) {
      chips.push({
        dimension: "facility",
        label: state.filters.facility
      });
    }

    if (state.filters.collector) {
      chips.push({
        dimension: "collector",
        label: state.filters.collector
      });
    }

    if (state.filters.dateFrom) {
      chips.push({
        dimension: "dateFrom",
        label: `From ${formatDate(state.filters.dateFrom)}`
      });
    }

    if (state.filters.dateTo) {
      chips.push({
        dimension: "dateTo",
        label: `To ${formatDate(state.filters.dateTo)}`
      });
    }

    if (state.returnWindowDays != null && Number(state.returnWindowDays) !== defaultReturnWindowDays()) {
      chips.push({ dimension: "returnWindow", label: `Return window: ${state.returnWindowDays} days` });
    }
    const hasFilters = chips.length > 0;

    if (els.activeFilterSummary) {
      els.activeFilterSummary.textContent = hasFilters
        ? chips.map((chip) => chip.label).join(" • ")
        : "None";
    }

    if (els.activeFilterBarStatus) {
      els.activeFilterBarStatus.textContent = hasFilters
        ? `${chips.length} active`
        : "None";
    }

    if (els.clearAllActiveFiltersBtn) {
      els.clearAllActiveFiltersBtn.disabled = !hasFilters;
    }

    if (!els.activeFilterChipList) return;

    if (!hasFilters) {
      els.activeFilterChipList.innerHTML =
        '<span class="active-filter-empty">No filters applied</span>';
      return;
    }

    els.activeFilterChipList.innerHTML = chips
      .map(
        (chip) => `
          <button
            type="button"
            class="active-filter-chip"
            data-clear-filter="${escapeHtml(chip.dimension)}"
            title="Remove ${escapeHtml(chip.label)} filter"
          >
            <span>${escapeHtml(chip.label)}</span>
            <span class="active-filter-chip-x" aria-hidden="true">×</span>
          </button>
        `
      )
      .join("");

    els.activeFilterChipList
      .querySelectorAll("[data-clear-filter]")
      .forEach((button) => {
        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          clearSingleFilter(button.dataset.clearFilter || "");
        });
      });
  }

  function populateFilters() {
    const participants = state.data?.participants || [];
    const diaries = state.data?.activityDiaries || [];
    const distributions = state.data?.deviceDistributions || [];
    const returns = state.data?.deviceReturns || [];
    const facilities = unique([...FACILITIES, ...participants.map(r => r.facility), ...diaries.map(r => r.facility), ...distributions.map(r => r.facility), ...returns.map(r => r.returnFacility)]);
    const collectors = unique([...participants, ...diaries, ...distributions, ...returns].map(r => r.dataCollector || "Unassigned")).sort((a,b) => a.localeCompare(b));
    if (state.filters.facility && !facilities.includes(state.filters.facility)) state.filters.facility = "";
    if (state.filters.collector && !collectors.includes(state.filters.collector)) state.filters.collector = "";

    els.facilityFilter.innerHTML =
      '<option value="">All facilities</option>' +
      facilities.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("");

    els.collectorFilter.innerHTML =
      '<option value="">All collectors</option>' +
      collectors.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join("");

    els.facilityFilter.value = state.filters.facility;
    els.collectorFilter.value = state.filters.collector;

    const options = state.data?.config?.returnWindowOptions || [1, 2, 3, 5, 7, 10, 14];
    if (state.returnWindowDays === null || !options.map(Number).includes(Number(state.returnWindowDays))) {
      state.returnWindowDays = defaultReturnWindowDays();
    }

    els.returnWindowFilter.innerHTML = options
      .map((days) => `<option value="${days}">${days} day${Number(days) === 1 ? "" : "s"}</option>`)
      .join("");
    syncFilterControls();
  }

  function renderFreshness() {
    const data = state.data;
    const main = data?.sourceStatus?.main || {};
    const devices = data?.sourceStatus?.devices || {};
    const bothSuccess = main.status === "success" && devices.status === "success";
    const refreshFailed = state.refreshState?.status === "failed";

    els.dataCurrentTo.textContent = formatDate(data?.fetchedAt, true);
    els.mainStatus.innerHTML =
      main.status === "success" ? "● Current" : "● Unavailable";
    els.devicesStatus.innerHTML =
      devices.status === "success" ? "● Current" : "● Unavailable";

    els.mainStatus.style.color = main.status === "success" ? COLORS.green : COLORS.red;
    els.devicesStatus.style.color = devices.status === "success" ? COLORS.green : COLORS.red;

    els.liveStatus.innerHTML = `
      <span class="status-dot ${bothSuccess && !refreshFailed ? "status-good" : "status-warning"}"></span>
      <span>${refreshFailed ? "Refresh failed; last verified data" : bothSuccess ? "Latest snapshot loaded" : "Production data unavailable"}</span>
    `;
  }

  function diaryCompletionScope(participants, diaries) {
    const recordedOnly = Boolean(state.filters.collector || state.filters.dateFrom || state.filters.dateTo);
    const expected = recordedOnly ? diaries.length : participants.length * Number(state.data?.config?.activityDiariesExpectedPerParticipant || 5);
    return { expected, recordedOnly };
  }

  function getOverviewMetrics() {
    const participants = filteredParticipants();
    const diaries = filteredDiaries();
    const target = Number(state.data?.config?.participantTarget || 200);
    const overallEnrolled = (state.data?.participants || []).length;
    const { expected: diaryExpected, recordedOnly: diaryRecordedOnly } = diaryCompletionScope(participants, diaries);
    const diaryComplete = diaries.filter((r) => r.diaryComplete).length;
    const sameDay = diaries.filter((r) => r.sameDayInterview === "Yes").length;
    const delayed = diaries.filter((r) => r.sameDayInterview === "No").length;
    const calls = sumBy(diaries, "callsMade");

    return {
      participants,
      diaries,
      target,
      enrolled: participants.length,
      overallEnrolled,
      remaining: Math.max(target - overallEnrolled, 0),
      recruitmentPct: percent(overallEnrolled, target),
      recruitingFacilities: unique(participants.map((r) => r.facility)).length,
      enrollmentComplete: participants.filter((r) => r.enrollmentComplete).length,
      maternalComplete: participants.filter((r) => r.maternalRecordComplete).length,
      physicalComplete: participants.filter((r) => r.physicalExamComplete).length,
      coreComplete: participants.filter(
        (r) => r.enrollmentComplete && r.maternalRecordComplete && r.physicalExamComplete
      ).length,
      diaryExpected,
      diaryRecordedOnly,
      diaryComplete,
      diaryOutstanding: Math.max(diaryExpected - diaryComplete, 0),
      diaryCompletionPct: percent(diaryComplete, diaryExpected),
      sameDay,
      delayed,
      onTimePct: percent(sameDay, sameDay + delayed),
      delayedPct: percent(delayed, sameDay + delayed),
      calls,
      avgCalls: average(diaries.map((r) => r.callsMade)),
      avgDelay: average(diaries.map((r) => r.delayDays)),
      maxDelay: Math.max(0, ...diaries.map((r) => Number(r.delayDays)).filter(Number.isFinite))
    };
  }

  function renderOverview() {
    const content = document.getElementById("overviewContent");
    const m = getOverviewMetrics();

    const facilityCounts = FACILITIES.map((facility) => ({
      facility,
      count: m.participants.filter((r) => r.facility === facility).length
    }));
    const forms = [
      { label: "Enrollment Form", expected: m.enrolled, completed: m.enrollmentComplete },
      { label: "Maternal Record Book", expected: m.enrolled, completed: m.maternalComplete },
      { label: "Case Report Form (CRF)", expected: m.enrolled, completed: m.physicalComplete },
      { label: m.diaryRecordedOnly ? "Activity Diary (recorded)" : "Activity Diary", expected: m.diaryExpected, completed: m.diaryComplete }
    ];

    content.innerHTML = `
      <div class="kpi-grid">
        ${kpiCard(
          state.filters.facility || state.filters.collector || state.filters.dateFrom || state.filters.dateTo
            ? "Participants in Filtered View"
            : "Participants Enrolled",
          number(m.enrolled),
          "info",
          state.filters.facility || state.filters.collector || state.filters.dateFrom || state.filters.dateTo
            ? `${m.overallEnrolled} enrolled overall`
            : `Target ${m.target}`
        )}
        ${kpiCard("Overall Study Target", number(m.target), "neutral", "Study-level target across four facilities")}
        ${kpiCard("Overall Recruitment Progress", `${number(m.recruitmentPct, 1)}%`, "positive", `${m.remaining} participants remaining overall`)}
        ${kpiCard("Activity Diaries Complete", number(m.diaryComplete), m.diaryOutstanding ? "warning" : "positive", m.diaryRecordedOnly ? `${m.diaryOutstanding} incomplete of ${m.diaryExpected} recorded` : `${m.diaryOutstanding} outstanding of ${m.diaryExpected}`)}
        ${kpiCard("Enrollment Forms Complete", number(m.enrollmentComplete), "positive")}
        ${kpiCard("Maternal Records Complete", number(m.maternalComplete), "positive")}
        ${kpiCard("Physical Exams Complete", number(m.physicalComplete), "positive")}
        ${kpiCard("On-Time Interviews", interviewRate(m.sameDay, m.sameDay + m.delayed), m.sameDay + m.delayed ? (m.onTimePct >= 80 ? "positive" : "warning") : "info", m.sameDay + m.delayed ? "" : "No recorded Yes/No responses in this selection")}
      </div>

      <div class="dashboard-grid">
        ${panel("Recruitment by Facility", chartCanvas("overviewRecruitment"), 6)}
        ${panel("Expected vs Completed Forms", chartCanvas("overviewForms"), 6)}
      </div>
    `;

    buildChart(
      "overviewRecruitment",
      {
        type: "bar",
        data: {
          labels: facilityCounts.map((r) => r.facility),
          datasets: [{
            label: "Participants",
            data: facilityCounts.map((r) => r.count),
            backgroundColor: COLORS.blue,
            borderRadius: 5
          }]
        },
        options: {
          indexAxis: "y",
          plugins: { legend: { display: false } }
        }
      },
      (label) => setFacilityFilter(label)
    );

    buildChart("overviewForms", {
      type: "bar",
      data: {
        labels: forms.map((r) => r.label),
        datasets: [
          {
            label: "Expected",
            data: forms.map((r) => r.expected),
            backgroundColor: "#BFD0DD",
            borderRadius: 4
          },
          {
            label: "Completed",
            data: forms.map((r) => r.completed),
            backgroundColor: COLORS.teal,
            borderRadius: 4
          }
        ]
      },
      options: { indexAxis: "y" }
    });
  }

  function renderRecruitment() {
    const content = document.getElementById("recruitmentContent");
    const participants = filteredParticipants();
    const target = Number(state.data?.config?.participantTarget || 200);
    const overallEnrolled = (state.data?.participants || []).length;
    const byFacility = FACILITIES.map((facility) => ({
      facility,
      count: participants.filter((r) => r.facility === facility).length
    }));
    const collectorMap = countBy(participants, "dataCollector");
    const collectors = [...collectorMap.entries()].map(([name, count]) => ({ name, count }));

    content.innerHTML = `
      <div class="kpi-grid">
        ${kpiCard(
          state.filters.facility || state.filters.collector || state.filters.dateFrom || state.filters.dateTo
            ? "Participants in Filtered View"
            : "Participants Enrolled",
          number(participants.length),
          "info",
          state.filters.facility || state.filters.collector || state.filters.dateFrom || state.filters.dateTo
            ? `${overallEnrolled} enrolled overall`
            : ""
        )}
        ${kpiCard("Overall Study Target", number(target), "neutral")}
        ${kpiCard("Overall Recruitment Progress", `${number(percent(overallEnrolled, target), 1)}%`, "positive")}
        ${kpiCard("Participants Remaining Overall", number(Math.max(target - overallEnrolled, 0)), "info")}
      </div>

      <div class="dashboard-grid">
        ${panel("Participants Enrolled by Facility", chartCanvas("recruitmentFacility"), 6)}
        ${panel("Participants by Data Collector", chartCanvas("recruitmentCollector"), 6)}
        ${panel("Weekly and Cumulative Recruitment", chartCanvas("recruitmentTrend", true), 12)}
        ${panel(
          "Participant Operational Status",
          table(
            ["Study ID", "Facility", "Enrollment Date", "Data Collector", "Physical Exam Date"],
            participants.map((r) => [
              escapeHtml(r.studyId || "—"),
              escapeHtml(r.facility || "—"),
              escapeHtml(formatDate(r.enrollmentDate)),
              escapeHtml(r.dataCollector || "—"),
              escapeHtml(formatDate(r.physicalExamDate))
            ]),
            participants.map((r) =>
              `data-filter-facility="${escapeHtml(r.facility)}" data-filter-collector="${escapeHtml(r.dataCollector)}"`
            )
          ),
          12
        )}
      </div>
    `;

    buildChart(
      "recruitmentFacility",
      {
        type: "bar",
        data: {
          labels: byFacility.map((r) => r.facility),
          datasets: [{
            label: "Participants",
            data: byFacility.map((r) => r.count),
            backgroundColor: COLORS.blue,
            borderRadius: 5
          }]
        },
        options: { indexAxis: "y", plugins: { legend: { display: false } } }
      },
      (label) => setFacilityFilter(label)
    );

    const weeklyRecruitment = weeklyCounts(participants, "enrollmentDate");
    let cumulativeRecruitment = 0;
    const cumulativeValues = weeklyRecruitment.map((row) => {
      cumulativeRecruitment += row.count;
      return cumulativeRecruitment;
    });

    buildChart("recruitmentTrend", {
      type: "bar",
      data: {
        labels: weeklyRecruitment.map((row) => formatDate(row.weekStart)),
        datasets: [
          {
            type: "bar",
            label: "Weekly Enrolled",
            data: weeklyRecruitment.map((row) => row.count),
            backgroundColor: "#BFD0DD",
            borderRadius: 4
          },
          {
            type: "line",
            label: "Cumulative Enrolled",
            data: cumulativeValues,
            borderColor: COLORS.teal,
            backgroundColor: COLORS.teal,
            borderWidth: 2,
            tension: 0.2,
            pointRadius: 3,
            pointHoverRadius: 4
          }
        ]
      }
    });

    buildChart(
      "recruitmentCollector",
      {
        type: "bar",
        data: {
          labels: collectors.map((r) => r.name),
          datasets: [{
            label: "Participants",
            data: collectors.map((r) => r.count),
            backgroundColor: COLORS.teal,
            borderRadius: 5
          }]
        },
        options: { indexAxis: "y", plugins: { legend: { display: false } } }
      },
      (label) => setCollectorFilter(label)
    );
  }

  function formRows(participants, diaries) {
    const diaryScope = diaryCompletionScope(participants, diaries);
    return [
      {
        form: "Enrollment Form",
        expected: participants.length,
        completed: participants.filter((r) => r.enrollmentComplete).length
      },
      {
        form: "Maternal Record Book",
        expected: participants.length,
        completed: participants.filter((r) => r.maternalRecordComplete).length
      },
      {
        form: "Case Report Form (CRF)",
        expected: participants.length,
        completed: participants.filter((r) => r.physicalExamComplete).length
      },
      {
        form: diaryScope.recordedOnly ? "Activity Diary (recorded)" : "Activity Diary",
        expected: diaryScope.expected,
        completed: diaries.filter((r) => r.diaryComplete).length
      }
    ].map((r) => ({
      ...r,
      missing: Math.max(r.expected - r.completed, 0),
      completionPct: percent(r.completed, r.expected)
    }));
  }

  function renderForms() {
    const content = document.getElementById("formsContent");
    const participants = filteredParticipants();
    const diaries = filteredDiaries();
    const forms = formRows(participants, diaries);
    const diaryScope = diaryCompletionScope(participants, diaries);

    content.innerHTML = `
      <div class="kpi-grid">
        ${kpiCard("Enrollment Complete", number(forms[0].completed), forms[0].missing ? "warning" : "positive")}
        ${kpiCard("Maternal Records Complete", number(forms[1].completed), forms[1].missing ? "warning" : "positive")}
        ${kpiCard("Physical Exams Complete", number(forms[2].completed), forms[2].missing ? "warning" : "positive")}
        ${kpiCard("Activity Diaries Complete", number(forms[3].completed), forms[3].missing ? "warning" : "positive", diaryScope.recordedOnly ? `${forms[3].missing} recorded forms incomplete` : `${forms[3].missing} outstanding`)}
      </div>

      <div class="dashboard-grid">
        ${panel("Expected vs Completed Forms", chartCanvas("formsCompletion"), 7)}
        ${panel(
          "Form Completion Detail",
          table(
            ["Form", "Expected", "Completed", "Missing", "Completion"],
            forms.map((r) => [
              escapeHtml(r.form),
              number(r.expected),
              number(r.completed),
              number(r.missing),
              `${number(r.completionPct, 1)}%`
            ])
          ),
          5
        )}
        ${panel("Core Form Completion by Facility", chartCanvas("formsByFacility", true), 12)}
      </div>
    `;

    buildChart("formsCompletion", {
      type: "bar",
      data: {
        labels: forms.map((r) => r.form),
        datasets: [
          {
            label: "Expected",
            data: forms.map((r) => r.expected),
            backgroundColor: "#BFD0DD",
            borderRadius: 4
          },
          {
            label: "Completed",
            data: forms.map((r) => r.completed),
            backgroundColor: COLORS.teal,
            borderRadius: 4
          }
        ]
      },
      options: { indexAxis: "y" }
    });

    const coreFormsByFacility = FACILITIES.map((facility) => {
      const rows = participants.filter((row) => row.facility === facility);
      return {
        facility,
        expected: rows.length * 3,
        completed:
          rows.filter((row) => row.enrollmentComplete).length +
          rows.filter((row) => row.maternalRecordComplete).length +
          rows.filter((row) => row.physicalExamComplete).length
      };
    });

    buildChart(
      "formsByFacility",
      {
        type: "bar",
        data: {
          labels: coreFormsByFacility.map((row) => row.facility),
          datasets: [
            {
              label: "Expected Core Forms",
              data: coreFormsByFacility.map((row) => row.expected),
              backgroundColor: "#BFD0DD",
              borderRadius: 4
            },
            {
              label: "Completed Core Forms",
              data: coreFormsByFacility.map((row) => row.completed),
              backgroundColor: COLORS.teal,
              borderRadius: 4
            }
          ]
        },
        options: { indexAxis: "y" }
      },
      (label) => setFacilityFilter(label)
    );
  }

  function renderDiary() {
    const content = document.getElementById("diaryContent");
    const diaries = filteredDiaries();
    const participants = filteredParticipants();
    const { expected, recordedOnly } = diaryCompletionScope(participants, diaries);
    const complete = diaries.filter((r) => r.diaryComplete).length;
    const sameDay = diaries.filter((r) => r.sameDayInterview === "Yes").length;
    const delayed = diaries.filter((r) => r.sameDayInterview === "No").length;
    const calls = sumBy(diaries, "callsMade");
    const avgCalls = average(diaries.map((r) => r.callsMade));
    const avgDelay = average(diaries.map((r) => r.delayDays));
    const maxDelay = Math.max(
      0,
      ...diaries.map((r) => Number(r.delayDays)).filter(Number.isFinite)
    );

    const participantWeekCalls = new Map();
    diaries.forEach((row, index) => {
      const week = weekStartMonday(row.diaryDate);
      const callsMade = Number(row.callsMade);
      if (!week || row.callsMade == null || row.callsMade === "" || !Number.isFinite(callsMade)) return;

      const participantKey =
        String(row.studyId || "").trim() ||
        `unidentified-${index}`;
      const key = `${week}::${participantKey}`;

      participantWeekCalls.set(
        key,
        (participantWeekCalls.get(key) || 0) + callsMade
      );
    });

    const callsByWeek = new Map();
    participantWeekCalls.forEach((callsMade, key) => {
      const week = key.split("::", 1)[0];
      if (!callsByWeek.has(week)) callsByWeek.set(week, []);
      callsByWeek.get(week).push(callsMade);
    });

    const meanCallsByWeek = [...callsByWeek.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([week, values]) => ({
        week,
        meanCalls: average(values) || 0
      }));

    const diariesByWeek = weeklyCounts(diaries, "diaryDate");

    content.innerHTML = `
      <div class="kpi-grid kpi-grid-6">
        ${kpiCard("Completion", `${number(percent(complete, expected), 1)}%`, complete < expected ? "warning" : "positive", `${complete} of ${expected}${recordedOnly ? " recorded" : " expected"}`)}
        ${kpiCard("Same-Day Interviews", interviewRate(sameDay, sameDay + delayed), sameDay + delayed ? "positive" : "info", sameDay + delayed ? `${sameDay} Yes` : "No recorded Yes/No responses in this selection")}
        ${kpiCard("Delayed Interviews", interviewRate(delayed, sameDay + delayed), sameDay + delayed ? (delayed ? "problem" : "positive") : "info", sameDay + delayed ? `${delayed} No` : "No recorded Yes/No responses in this selection")}
        ${kpiCard("Avg Call Attempts", number(avgCalls, 2), "info", `${calls} exact attempts; More excluded`)}
        ${kpiCard("Avg Delay", number(avgDelay, 2), avgDelay > 0 ? "warning" : "positive", "Days")}
        ${kpiCard("Max Delay", number(maxDelay), maxDelay > 0 ? "problem" : "positive", "Days")}
      </div>

      <div class="dashboard-grid">
        ${panel("Mean Weekly Total Call Attempts per Participant", chartCanvas("diaryCalls", true), 4, "", "For each Monday–Sunday week, add the numeric call attempts across each participant’s diary records, then average those participant totals. Weeks use diary dates and the current filters. More and blank answers are omitted; participants with no numeric answers are excluded. Answers of 3 and 2 for one participant contribute a weekly total of 5. This is not the mean per diary interview.")}
        ${panel("Interview Held on Same Day", chartCanvas("diaryTiming", true), 4)}
        ${panel("Activity Diaries Recorded per Week", chartCanvas("diaryInstances", true), 4)}
        ${panel(
          "Activity Diary Operational Detail",
          table(
            ["Facility", "Data Collector", "Instance", "Diary Date", "Interview Type", "Same-Day", "Interview Date", "Delay", "Calls"],
            diaries.map((r) => [
              escapeHtml(r.facility || "—"),
              escapeHtml(r.dataCollector || "—"),
              number(r.diaryInstance),
              escapeHtml(formatDate(r.diaryDate)),
              escapeHtml(r.interviewType || "—"),
              escapeHtml(r.sameDayInterview || "—"),
              escapeHtml(formatDate(r.interviewDate)),
              r.delayDays === null ? "—" : number(r.delayDays),
              r.callsMade == null ? escapeHtml(r.callAttemptLabel || "—") : number(r.callsMade)
            ]),
            diaries.map((r) =>
              `data-filter-facility="${escapeHtml(r.facility)}" data-filter-collector="${escapeHtml(r.dataCollector)}"`
            )
          ),
          12
        )}
      </div>
    `;

    buildChart("diaryCalls", {
      type: "line",
      data: {
        labels: meanCallsByWeek.map((row) => formatDate(row.week)),
        datasets: [{
          label: "Mean weekly total per participant",
          data: meanCallsByWeek.map((row) => row.meanCalls),
          borderColor: COLORS.blue,
          backgroundColor: COLORS.blue,
          pointRadius: 4,
          pointHoverRadius: 5,
          tension: 0.25
        }]
      },
      options: {
        plugins: { legend: { display: false } },
        scales: {
          y: {
            beginAtZero: true,
            ticks: { precision: 1 }
          }
        }
      }
    });

    buildChart("diaryTiming", {
      type: "bar",
      data: {
        labels: ["No", "Yes"],
        datasets: [{
          label: "Diaries",
          data: [delayed, sameDay],
          backgroundColor: [COLORS.red, COLORS.teal],
          borderRadius: 5
        }]
      },
      options: { plugins: { legend: { display: false } } }
    });

    buildChart("diaryInstances", {
      type: "bar",
      data: {
        labels: diariesByWeek.map((row) => formatDate(row.weekStart)),
        datasets: [{
          label: "Activity Diaries",
          data: diariesByWeek.map((row) => row.count),
          backgroundColor: COLORS.teal,
          borderRadius: 5
        }]
      },
      options: { plugins: { legend: { display: false } } }
    });
  }

  function deviceStatusWithWindow(deviceSet, windowDays) {
    if (!deviceSet) return { status: "Unknown", expectedReturnDate: "", isOverdue: false };
    if (deviceSet.currentStatus === "Not distributed") {
      return { status: "Not distributed", expectedReturnDate: "", isOverdue: false };
    }
    if (deviceSet.currentStatus === "Returned") {
      return {
        status: "Returned",
        expectedReturnDate: deviceSet.latestDistributionDate
          ? addDays(deviceSet.latestDistributionDate, windowDays)
          : "",
        isOverdue: false
      };
    }

    if (!deviceSet.latestDistributionDate) {
      return { status: "No distribution date", expectedReturnDate: "", isOverdue: false };
    }

    const expected = addDays(deviceSet.latestDistributionDate, windowDays);
    const today = new Date().toISOString().slice(0, 10);
    const isOverdue = today > expected;
    const status = isOverdue
      ? "Overdue"
      : today === expected
        ? "Due today"
        : "Within return window";

    return {
      status,
      expectedReturnDate: expected,
      isOverdue
    };
  }

  function addDays(dateString, days) {
    if (!dateString) return "";
    const ms = Date.parse(`${dateString}T00:00:00Z`);
    if (!Number.isFinite(ms)) return "";
    return new Date(ms + Number(days) * 86400000).toISOString().slice(0, 10);
  }

  function renderDevices() {
    const content = document.getElementById("devicesContent");
    const deviceSets = filteredDeviceSets();
    const returns = filteredReturns();
    const distributions = filteredDistributions();
    const knownComponents = componentRows();
    const componentsReturned = sumBy(knownComponents, "componentsReturned");
    const componentsExpected = sumBy(knownComponents, "componentsExpected");
    const completeReturns = returns.filter(
      (r) => r.returnCompletenessStatus === "Complete"
    ).length;
    const incompleteReturns = returns.filter(
      (r) => r.returnCompletenessStatus === "Incomplete"
    ).length;
    const overdue = deviceSets.filter((row) =>
      deviceStatusWithWindow(row, state.returnWindowDays).isOverdue
    ).length;
    const hasReturns = returns.length > 0;
    const hasComponentData = componentsExpected > 0;

    const returnsByFacility = unique([...FACILITIES, ...returns.map(r => r.returnFacility)]).map((facility) => ({
      facility,
      returned: returns.filter((row) => row.returnFacility === facility).length
    }));

    const currentComplete = deviceSets.filter(
      (row) =>
        row.currentStatus === "Returned" &&
        row.currentReturnCompleteness === "Complete"
    ).length;
    const currentIncomplete = deviceSets.filter(
      (row) => row.currentStatus === "Returned" && row.currentReturnCompleteness === "Incomplete"
    ).length;
    const currentUnknown = deviceSets.filter(r => r.currentStatus === "Returned" && !["Complete","Incomplete"].includes(r.currentReturnCompleteness)).length;
    const hasCurrentReturns = currentComplete + currentIncomplete + currentUnknown > 0;

    content.innerHTML = `
      <div class="kpi-grid kpi-grid-6">
        ${kpiCard("Returned Device Sets", number(returns.length), "info")}
        ${kpiCard("Complete Returns", number(completeReturns), "positive")}
        ${kpiCard("Incomplete Returns", number(incompleteReturns), incompleteReturns ? "problem" : "positive")}
        ${hasComponentData
          ? kpiCard(
              "Component Completeness",
              `${number(percent(componentsReturned, componentsExpected), 1)}%`,
              incompleteReturns ? "warning" : "positive",
              `${componentsReturned} of ${componentsExpected}`
            )
          : kpiCard(
              "Component Completeness",
              "—",
              "neutral",
              hasReturns ? "No verified component totals for these returns" : "No device returns recorded yet"
            )}
        ${kpiCard("Return Window", `${state.returnWindowDays} days`, "neutral", state.data?.config?.returnWindowDays ? "Project policy" : "Scenario selection")}
        ${kpiCard("Overdue Devices", number(overdue), overdue ? "problem" : "positive")}
      </div>

      <div class="dashboard-grid">
        ${panel(
          "Devices Returned by Facility",
          hasReturns
            ? chartCanvas("deviceFacility")
            : emptyState("No device returns recorded yet."),
          6
        )}
        ${panel(
          "Current Device Return Status",
          hasCurrentReturns
            ? chartCanvas("deviceStatus")
            : emptyState("No returned device sets are available to classify as complete or incomplete."),
          6
        )}
        ${panel("Weekly Device Distribution vs Return", chartCanvas("deviceWeeklyFlow", true), 12)}
        ${panel(
          "Current Device Set Detail",
          table(
            ["Device Set", "Lifecycle", "Return Completeness", "Facility", "Study ID", "Distributed", "Returned", "Components", "Missing Components"],
            deviceSets.map((r) => {
              const scenario = deviceStatusWithWindow(r, state.returnWindowDays);
              const facility = currentDeviceFacility(r) || "—";
              const completeness =
                r.currentReturnCompleteness ||
                (r.currentStatus === "Returned" ? "Unknown" : "Awaiting return");

              return [
                escapeHtml(r.deviceSet || "—"),
                statusChip(scenario.status),
                statusChip(completeness),
                escapeHtml(facility),
                escapeHtml(r.latestStudyId || "—"),
                escapeHtml(formatDate(r.latestDistributionDate)),
                escapeHtml(formatDate(r.latestReturnDate)),
                r.currentStatus === "Returned" && r.componentsExpected && r.componentsReturned != null
                  ? `${number(r.componentsReturned)} / ${number(r.componentsExpected)}`
                  : "—",
                escapeHtml(r.currentStatus === "Returned" ? r.missingComponents || "—" : "—")
              ];
            }),
            deviceSets.map((r) =>
              `data-filter-facility="${escapeHtml(currentDeviceFacility(r))}"`
            )
          ),
          12
        )}
      </div>
    `;

    if (hasReturns) {
      buildChart(
        "deviceFacility",
        {
        type: "bar",
        data: {
          labels: returnsByFacility.map((row) => row.facility),
          datasets: [{
            label: "Returned Device Sets",
            data: returnsByFacility.map((row) => row.returned),
            backgroundColor: COLORS.teal,
            borderRadius: 5
          }]
        },
        options: { plugins: { legend: { display: false } } }
      },
        (label) => setFacilityFilter(label)
      );
    }

    const distributionWeeks = weeklyCounts(distributions, "distributionDate");
    const returnWeeks = weeklyCounts(returns, "returnDate");
    const allWeeks = unique([
      ...distributionWeeks.map((row) => row.weekStart),
      ...returnWeeks.map((row) => row.weekStart)
    ]).sort();
    const distributionWeekMap = new Map(
      distributionWeeks.map((row) => [row.weekStart, row.count])
    );
    const returnWeekMap = new Map(
      returnWeeks.map((row) => [row.weekStart, row.count])
    );

    buildChart("deviceWeeklyFlow", {
      type: "bar",
      data: {
        labels: allWeeks.map((week) => formatDate(week)),
        datasets: [
          {
            label: "Distributed",
            data: allWeeks.map((week) => distributionWeekMap.get(week) || 0),
            backgroundColor: COLORS.blue,
            borderRadius: 4
          },
          {
            label: "Returned",
            data: allWeeks.map((week) => returnWeekMap.get(week) || 0),
            backgroundColor: COLORS.teal,
            borderRadius: 4
          }
        ]
      }
    });

    if (hasCurrentReturns) {
      buildChart("deviceStatus", {
        type: "bar",
        data: {
          labels: ["Complete", "Incomplete", "Unknown"],
          datasets: [{
            label: "Device Sets",
            data: [currentComplete, currentIncomplete, currentUnknown],
            backgroundColor: [COLORS.green, COLORS.red, COLORS.slate],
            borderRadius: 5
          }]
        },
        options: { plugins: { legend: { display: false } } }
      });
    } else {
      destroyChart("deviceStatus");
    }
    if (!hasReturns) destroyChart("deviceFacility");
  }

  function dataQualityIssues() {
    const participants = filteredParticipants();
    const diaries = filteredDiaries();
    const returns = filteredReturns();
    const { expected: expectedDiaries, recordedOnly } = diaryCompletionScope(participants, diaries);
    const completedDiaries = diaries.filter((r) => r.diaryComplete).length;
    const sourceStatus = state.data?.sourceStatus || {};
    const targetConfig = state.data?.config?.facilityTargets || {};
    const targetGaps = FACILITIES.filter((facility) => {
      const target = targetConfig[facility];
      return !target?.target || !target?.arm;
    }).length;

    return [
      {
        name: recordedOnly ? "Incomplete Recorded Activity Diaries" : "Outstanding Activity Diaries",
        count: Math.max(expectedDiaries - completedDiaries, 0),
        severity: "High"
      },
      {
        name: "Incomplete Device Returns",
        count: returns.filter(incompleteReturn).length,
        severity: "High"
      },
      {
        name: "Return Logs Missing Return Date",
        count: returns.filter((r) => !r.returnDate).length,
        severity: "High"
      },
      {
        name: "Overdue Devices",
        count: filteredDeviceSets().filter((row) =>
          deviceStatusWithWindow(row, state.returnWindowDays).isOverdue
        ).length,
        severity: "High"
      },
      {
        name: "Delayed Interviews",
        count: diaries.filter((r) => r.sameDayInterview === "No").length,
        severity: "Medium"
      },
      {
        name: "Incomplete Enrollment Forms",
        count: participants.filter((r) => !r.enrollmentComplete).length,
        severity: "High"
      },
      {
        name: "Incomplete Maternal Record Books",
        count: participants.filter((r) => !r.maternalRecordComplete).length,
        severity: "High"
      },
      {
        name: "Incomplete Case Report Forms",
        count: participants.filter((r) => !r.physicalExamComplete).length,
        severity: "High"
      },
      {
        name: "Facility Targets Not Configured",
        count: targetGaps,
        severity: "Medium"
      },
      {
        name: "Unassigned Data-Collector Tasks",
        count: participants.filter((r) => !r.dataCollector || r.dataCollector === "Unassigned").length,
        severity: "Medium"
      },
      {
        name: "REDCap Source Errors",
        count: [sourceStatus.main, sourceStatus.devices].filter((s) => s?.status !== "success").length,
        severity: "Critical"
      }
    ];
  }

  function renderQuality() {
    const content = document.getElementById("qualityContent");
    const issues = dataQualityIssues();
    const diaries = filteredDiaries();
    const delayed = diaries.filter((r) => r.sameDayInterview === "No");
    const incompleteReturns = filteredReturns().filter(incompleteReturn);
    const recordedOnly = diaryCompletionScope(filteredParticipants(), diaries).recordedOnly;
    const majorIssueCount = issues.filter((r) => ["High", "Critical"].includes(r.severity))
      .reduce((sum, r) => sum + r.count, 0);

    content.innerHTML = `
      <div class="kpi-grid">
        ${kpiCard("High / Critical Issues", number(majorIssueCount), majorIssueCount ? "problem" : "positive")}
        ${kpiCard(recordedOnly ? "Incomplete Recorded Diaries" : "Outstanding Diaries", number(issues.find((r) => r.name === (recordedOnly ? "Incomplete Recorded Activity Diaries" : "Outstanding Activity Diaries"))?.count || 0), "warning", recordedOnly ? "Within selected records" : "Planned study-level gap")}
        ${kpiCard("Incomplete Returns", number(incompleteReturns.length), incompleteReturns.length ? "problem" : "positive")}
        ${kpiCard("Delayed Interviews", number(delayed.length), delayed.length ? "warning" : "positive")}
      </div>

      <div class="dashboard-grid">
        ${panel("Issues by Type", chartCanvas("qualityIssues", true), 7, "warning-panel")}
        ${panel(
          "Issues Requiring Follow-up",
          `<div class="issue-list">
            ${issues.map((issue) => `
              <div class="issue-row">
                <span class="issue-name">${escapeHtml(issue.name)}</span>
                <strong class="issue-count">${number(issue.count)}</strong>
                ${severityChip(issue.severity)}
              </div>
            `).join("")}
          </div>`,
          5,
          "warning-panel"
        )}

        ${panel(
          "Delayed Activity Diary Follow-up",
          table(
            ["Facility", "Collector", "Study ID", "Diary Date", "Interview Date", "Delay", "Calls"],
            delayed.map((r) => [
              escapeHtml(r.facility || "—"),
              escapeHtml(r.dataCollector || "—"),
              escapeHtml(r.studyId || "—"),
              escapeHtml(formatDate(r.diaryDate)),
              escapeHtml(formatDate(r.interviewDate)),
              r.delayDays === null ? "—" : number(r.delayDays),
              r.callsMade == null ? escapeHtml(r.callAttemptLabel || "—") : number(r.callsMade)
            ])
          ),
          7,
          delayed.length ? "problem-panel" : ""
        )}

        ${panel(
          "Incomplete Device Returns",
          table(
            ["Device Set", "Facility", "Return Date", "Components Returned", "Components Expected", "Missing Components"],
            incompleteReturns.map((r) => [
              escapeHtml(r.deviceSet || "—"),
              escapeHtml(r.returnFacility || "—"),
              escapeHtml(formatDate(r.returnDate)),
              r.componentsReturned === null ? "—" : number(r.componentsReturned),
              number(r.componentsExpected),
              escapeHtml(r.missingComponents || "—")
            ])
          ),
          12,
          incompleteReturns.length ? "problem-panel" : ""
        )}
      </div>
    `;

    buildChart("qualityIssues", {
      type: "bar",
      data: {
        labels: issues.map((issue) => issue.name),
        datasets: [{
          label: "Issue Count",
          data: issues.map((issue) => issue.count),
          backgroundColor: issues.map((issue) => {
            if (issue.severity === "Critical") return COLORS.red;
            if (issue.severity === "High") return "#D96B6B";
            if (issue.severity === "Medium") return COLORS.amber;
            return COLORS.slate;
          }),
          borderRadius: 4
        }]
      },
      options: {
        indexAxis: "y",
        plugins: { legend: { display: false } }
      }
    });
  }

  function renderSync() {
    const content = document.getElementById("syncContent");
    const main = state.data?.sourceStatus?.main || {};
    const devices = state.data?.sourceStatus?.devices || {};
    const allCurrent = main.status === "success" && devices.status === "success";

    const sourceRows = [
      ["Main REDCap", `PID ${main.pid || 115}`, statusChip(main.status === "success" ? "Current" : "Error"), main.message || "Live API access"],
      ["Devices REDCap", `PID ${devices.pid || 116}`, statusChip(devices.status === "success" ? "Current" : "Error"), devices.message || "Live API access"]
    ];

    content.innerHTML = `
      <div class="kpi-grid">
        ${kpiCard("Data Current To", formatDate(state.data?.fetchedAt, true), allCurrent ? "positive" : "warning")}
        ${kpiCard("Main REDCap", main.status === "success" ? "Current" : "Error", main.status === "success" ? "positive" : "problem", `PID ${main.pid || 115}`)}
        ${kpiCard("Devices REDCap", devices.status === "success" ? "Current" : "Error", devices.status === "success" ? "positive" : "problem", `PID ${devices.pid || 116}`)}
        ${kpiCard("Access", "Signed in", "info", "Project access required")}
      </div>

      <div class="dashboard-grid">
        ${panel(
          "Live Data Sources",
          table(["Source", "Project", "Status", "Detail"], sourceRows),
          12
        )}
      </div>
    `;
  }

  function collectorPerformanceRows() {
    const participants = filteredParticipants();
    const diaries = filteredDiaries();
    const collectors = unique([...participants, ...diaries].map(r => r.dataCollector));

    return collectors.map((collector) => {
      const collectorParticipants = participants.filter((r) => r.dataCollector === collector);
      const collectorDiaries = diaries.filter((r) => r.dataCollector === collector);
      const coreTasks = collectorParticipants.length * 3;
      const diaryTasks = collectorDiaries.length;
      const tasksRecorded = coreTasks + diaryTasks;
      const tasksCompleted =
        collectorParticipants.filter((r) => r.enrollmentComplete).length +
        collectorParticipants.filter((r) => r.maternalRecordComplete).length +
        collectorParticipants.filter((r) => r.physicalExamComplete).length +
        collectorDiaries.filter((r) => r.diaryComplete).length;

      return {
        collector,
        facility: unique([...collectorParticipants, ...collectorDiaries].map(r => r.facility)).join(", "),
        participants: collectorParticipants.length,
        tasksRecorded,
        tasksCompleted,
        completionPct: percent(tasksCompleted, tasksRecorded),
        delayedDiaries: collectorDiaries.filter((r) => r.sameDayInterview === "No").length,
        callAttempts: sumBy(collectorDiaries, "callsMade"),
        averageDelay: average(collectorDiaries.map((r) => r.delayDays))
      };
    });
  }

  function facilityTargetRows() {
    const participants = filteredParticipants();
    const targetConfig = state.data?.config?.facilityTargets || {};

    return FACILITIES.map((facility) => {
      const config = targetConfig[facility] || {};
      const enrolled = participants.filter((r) => r.facility === facility).length;
      const target = Number(config.target);
      const configured = Boolean(config.arm && Number.isFinite(target) && target > 0);
      return {
        facility,
        arm: config.arm || "Not configured",
        target: configured ? target : null,
        enrolled,
        remaining: configured ? Math.max(target - enrolled, 0) : null,
        attainmentPct: configured ? percent(enrolled, target) : null,
        configured
      };
    });
  }


  function renderAdminConfigurationPanel() {
    if (!isAdminUser()) return "";

    const config = state.data?.config || {};
    const targets = config.facilityTargets || {};
    const returnOptions = config.returnWindowOptions || [1, 2, 3, 5, 7, 10, 14];

    const facilityRows = FACILITIES.map((facility, index) => {
      const row = targets[facility] || {};
      const safeFacility = escapeHtml(facility);
      return `
        <div class="config-facility-row" data-config-facility="${safeFacility}">
          <div class="config-facility-name">${safeFacility}</div>
          <label>
            <span>Study arm</span>
            <select class="config-arm-input" data-facility-index="${index}">
              <option value="" ${!row.arm ? "selected" : ""}>Not configured</option>
              <option value="Intervention" ${row.arm === "Intervention" ? "selected" : ""}>Intervention</option>
              <option value="Control" ${row.arm === "Control" ? "selected" : ""}>Control</option>
            </select>
          </label>
          <label>
            <span>Recruitment target</span>
            <input
              class="config-target-input"
              data-facility-index="${index}"
              type="number"
              min="1"
              step="1"
              value="${row.target ?? ""}"
              placeholder="Target"
            >
          </label>
        </div>
      `;
    }).join("");

    return `
      <article class="panel span-12 admin-config-panel">
        <div class="panel-title-row">
          <div>
            <h3>Administrator Configuration</h3>
            <span>Changes are audit logged and apply to all WP2 dashboard users.</span>
          </div>
        </div>

        <div class="config-summary-grid">
          <label>
            <span>Overall participant target</span>
            <input id="configParticipantTarget" type="number" min="1" step="1"
              value="${Number(config.participantTarget || 200)}">
          </label>

          <label>
            <span>Expected Activity Diaries per participant</span>
            <input id="configExpectedDiaries" type="number" min="1" max="30" step="1"
              value="${Number(config.activityDiariesExpectedPerParticipant || 5)}">
          </label>

          <label>
            <span>Default device return window</span>
            <select id="configReturnWindow">
              <option value="" ${config.returnWindowDays ? "" : "selected"}>Not configured</option>
              ${returnOptions.map((days) => `
                <option value="${days}" ${Number(config.returnWindowDays) === Number(days) ? "selected" : ""}>
                  ${days} day${Number(days) === 1 ? "" : "s"}
                </option>
              `).join("")}
            </select>
          </label>

          <label class="config-wide-field">
            <span>Manual refresh service URL</span>
            <input
              id="configRefreshEndpoint"
              type="url"
              value="${escapeHtml(state.refreshEndpoint || "")}"
              placeholder="https://nhrc-physio-hemab-refresh.YOUR-SUBDOMAIN.workers.dev"
            >
            <small>Free Cloudflare Worker endpoint used by users assigned to Physio-HeMAB WP2.</small>
          </label>
        </div>

        <div class="config-facility-grid">
          ${facilityRows}
        </div>

        <div class="config-actions">
          <button type="button" class="btn btn-primary" id="saveWp2ConfigBtn">
            Save WP2 configuration
          </button>
          <span id="wp2ConfigMessage" class="config-message"></span>
        </div>
      </article>
    `;
  }

  async function saveAdminConfiguration() {
    if (!isAdminUser()) return;

    const message = document.getElementById("wp2ConfigMessage");
    const button = document.getElementById("saveWp2ConfigBtn");
    const participantTarget = Number(document.getElementById("configParticipantTarget")?.value);
    const expectedDiaries = Number(document.getElementById("configExpectedDiaries")?.value);
    const returnWindowRaw = document.getElementById("configReturnWindow")?.value || "";
    const refreshEndpointRaw =
      document.getElementById("configRefreshEndpoint")?.value?.trim() || "";
    const facilityTargets = {};

    if (refreshEndpointRaw && !/^https:\/\//i.test(refreshEndpointRaw)) {
      const message = document.getElementById("wp2ConfigMessage");
      if (message) {
        message.className = "config-message error";
        message.textContent = "Refresh service URL must use HTTPS.";
      }
      return;
    }

    FACILITIES.forEach((facility, index) => {
      const arm = document.querySelector(`.config-arm-input[data-facility-index="${index}"]`)?.value || "";
      const targetRaw = document.querySelector(`.config-target-input[data-facility-index="${index}"]`)?.value || "";

      if (arm || targetRaw) {
        facilityTargets[facility] = {
          arm,
          target: targetRaw ? Number(targetRaw) : null
        };
      }
    });

    if (message) {
      message.className = "config-message";
      message.textContent = "Saving…";
    }
    if (button) button.disabled = true;

    try {
      const firestore = getFirestoreBridge();
      const parentFirebase = window.parent?.firebase || window.firebase;
      const serverTimestamp =
        parentFirebase?.firestore?.FieldValue?.serverTimestamp?.();

      const update = {
        wp2Config: {
          participantTarget,
          activityDiariesExpectedPerParticipant: expectedDiaries,
          returnWindowDays: returnWindowRaw ? Number(returnWindowRaw) : null,
          facilityTargets
        },
        wp2RefreshEndpoint: refreshEndpointRaw
      };

      if (serverTimestamp) {
        update.updatedAt = serverTimestamp;
      }

      await firestore
        .collection("projects")
        .doc("physio-hemab-wp2")
        .set(update, { merge: true });

      if (message) {
        message.className = "config-message success";
        message.textContent = "Configuration saved. Refreshing dashboard…";
      }

      await loadDashboard(false);
    } catch (error) {
      console.error("WP2 configuration save failed", error);
      if (message) {
        message.className = "config-message error";
        message.textContent =
          error?.message || "Configuration could not be saved.";
      }
    } finally {
      if (button) button.disabled = false;
    }
  }

  function wirePerformanceConfiguration() {
    const saveButton = document.getElementById("saveWp2ConfigBtn");
    if (saveButton) {
      saveButton.addEventListener("click", saveAdminConfiguration);
    }
  }

  function renderPerformance() {
    const content = document.getElementById("performanceContent");
    const performance = collectorPerformanceRows();
    const targets = facilityTargetRows();
    const targetGaps = targets.filter((r) => !r.configured).length;

    content.innerHTML = `
      <div class="kpi-grid">
        ${kpiCard("Data Collectors", number(performance.length), "info")}
        ${kpiCard("Collector Attribution Gaps", number(filteredParticipants().filter((r) => !r.dataCollector || r.dataCollector === "Unassigned").length), "positive")}
        ${kpiCard("Target Configuration Gaps", number(targetGaps), targetGaps ? "warning" : "positive")}
        ${kpiCard("Recruiting Facilities", number(unique(filteredParticipants().map((r) => r.facility)).length), "info", "of 4 facilities")}
      </div>

      ${targetGaps ? `
        <div class="config-notice">
          Facility-specific 60/40 Intervention/Control mapping has not yet been approved in the project configuration.
          Target-attainment values remain intentionally blank rather than guessed.
        </div>
      ` : ""}

      <div class="dashboard-grid" style="margin-top:10px;">
        ${panel("Participants Assigned by Data Collector", chartCanvas("performanceCollector"), 6)}
        ${panel("Current Enrollment by Facility", chartCanvas("performanceFacility"), 6)}
        ${panel(
          "Collector Performance Detail",
          table(
            ["Data Collector", "Facility", "Participants", "Tasks", "Completed", "Completion", "Delayed Diaries", "Calls", "Avg Delay"],
            performance.map((r) => [
              escapeHtml(r.collector),
              escapeHtml(r.facility || "—"),
              number(r.participants),
              number(r.tasksRecorded),
              number(r.tasksCompleted),
              `${number(r.completionPct, 1)}%`,
              number(r.delayedDiaries),
              number(r.callAttempts),
              r.averageDelay === null ? "—" : number(r.averageDelay, 2)
            ]),
            performance.map((r) => `data-filter-collector="${escapeHtml(r.collector)}"`)
          ),
          12
        )}
        ${panel(
          "Facility Target Attainment",
          table(
            ["Facility", "Study Arm", "Target", "Enrolled", "Remaining", "Attainment"],
            targets.map((r) => [
              escapeHtml(r.facility),
              escapeHtml(r.arm),
              r.target === null ? "—" : number(r.target),
              number(r.enrolled),
              r.remaining === null ? "—" : number(r.remaining),
              r.attainmentPct === null ? "—" : `${number(r.attainmentPct, 1)}%`
            ])
          ),
          12
        )}
        ${renderAdminConfigurationPanel()}
      </div>
    `;

    buildChart(
      "performanceCollector",
      {
        type: "bar",
        data: {
          labels: performance.map((r) => r.collector),
          datasets: [{
            label: "Participants",
            data: performance.map((r) => r.participants),
            backgroundColor: COLORS.teal,
            borderRadius: 5
          }]
        },
        options: { indexAxis: "y", plugins: { legend: { display: false } } }
      },
      (label) => setCollectorFilter(label)
    );

    const byFacility = FACILITIES.map((facility) => ({
      facility,
      count: filteredParticipants().filter((r) => r.facility === facility).length
    }));

    buildChart(
      "performanceFacility",
      {
        type: "bar",
        data: {
          labels: byFacility.map((r) => r.facility),
          datasets: [{
            label: "Participants",
            data: byFacility.map((r) => r.count),
            backgroundColor: COLORS.blue,
            borderRadius: 5
          }]
        },
        options: { indexAxis: "y", plugins: { legend: { display: false } } }
      },
      (label) => setFacilityFilter(label)
    );
  }

  function downloadCsv(headers, rows, name) {
    // Neutralise spreadsheet formulas, including cells with leading whitespace.
    const cell = value => '"' + String(value ?? "").replace(/^([\s]*[=+@-])/, "'$1").replace(/"/g, '""') + '"';
    const blob = new Blob(["\ufeff" + [headers, ...rows].map(row => row.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = name + ".csv"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function enhanceTables() {
    document.querySelectorAll(".dashboard-section.active-section .table-wrap").forEach(wrap => {
      const tableElement = wrap.querySelector("table");
      const rows = Array.from(tableElement.tBodies[0].rows);
      const headers = Array.from(tableElement.tHead.rows[0].cells);
      const controls = document.createElement("div");
      controls.className = "table-tools";
      controls.innerHTML = '<label>Search table <input type="search" aria-label="Search this table"></label><button type="button" class="btn btn-secondary">Download filtered CSV</button><span role="status"></span>';
      wrap.before(controls);
      let page = 0;
      const pager = document.createElement("div"); pager.className = "table-tools";
      pager.innerHTML = '<button type="button" class="btn btn-secondary">Previous</button><span></span><button type="button" class="btn btn-secondary">Next</button>';
      wrap.after(pager);
      const search = controls.querySelector("input");
      const matches = () => Array.from(tableElement.tBodies[0].rows).filter(row => row.textContent.toLowerCase().includes(search.value.trim().toLowerCase()));
      const render = () => {
        const selected = matches(); const pages = Math.max(1, Math.ceil(selected.length / 25));
        page = Math.max(0, Math.min(page, pages - 1)); rows.forEach(row => { row.hidden = true; });
        selected.slice(page * 25, (page + 1) * 25).forEach(row => { row.hidden = false; });
        controls.querySelector('[role="status"]').textContent = selected.length + " of " + rows.length + " rows";
        pager.querySelector("span").textContent = "Page " + (page + 1) + " of " + pages;
        pager.firstElementChild.disabled = page === 0; pager.lastElementChild.disabled = page + 1 >= pages;
      };
      search.oninput = () => { page = 0; render(); };
      pager.firstElementChild.onclick = () => { page--; render(); };
      pager.lastElementChild.onclick = () => { page++; render(); };
      controls.querySelector("button").onclick = () => downloadCsv(headers.map(h => h.textContent), matches().map(row => Array.from(row.cells, c => c.textContent)), "wp2-" + state.section);
      headers.forEach((header, column) => {
        const label = header.textContent; const button = document.createElement("button");
        button.type = "button"; button.textContent = label; let direction = 1;
        header.scope = "col"; header.replaceChildren(button);
        button.onclick = () => {
          rows.sort((a, b) => direction * a.cells[column].textContent.localeCompare(b.cells[column].textContent, undefined, { numeric: true }));
          headers.forEach(h => h.removeAttribute("aria-sort")); header.setAttribute("aria-sort", direction === 1 ? "ascending" : "descending");
          rows.forEach(row => tableElement.tBodies[0].append(row)); direction *= -1; page = 0; render();
        };
      });
      render();
    });
  }

  function activityEvents() {
    const events = [];
    const add = (rows, field, type, facilityField = "facility", idField = "studyId") => rows.forEach(row => {
      if (row[field]) events.push({ date: row[field], type, id: row[idField], facility: row[facilityField], collector: row.dataCollector });
    });
    add(filteredParticipants(), "enrollmentDate", "Enrollment");
    add((state.data.participants || []).filter(row => (!state.filters.facility || row.physicalExamFacility === state.filters.facility) && (!state.filters.collector || row.dataCollector === state.filters.collector) && dateInRange(row.physicalExamDate)), "physicalExamDate", "CRF", "physicalExamFacility");
    add(filteredDiaries(), "diaryDate", "Diary");
    add(filteredDistributions(), "distributionDate", "Distribution", "facility", "deviceSet");
    add(filteredReturns(), "returnDate", "Return", "returnFacility", "deviceSet");
    return events.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }

  function historicalDevices(cutoff) {
    const bySet = new Map();
    const add = (rows, field, type) => rows.forEach(row => {
      const date = String(row[field] || "").slice(0, 10);
      if (!row.deviceSet || !date || date > cutoff) return;
      const previous = bySet.get(row.deviceSet);
      if (!previous || date > previous.date) bySet.set(row.deviceSet, { row, date, type });
      else if (date === previous.date && type !== previous.type) bySet.set(row.deviceSet, { row, date, type: "Same-day order unknown" });
    });
    add(state.data.deviceDistributions || [], "distributionDate", "Distributed");
    add(state.data.deviceReturns || [], "returnDate", "Returned");
    return [...bySet].filter(([, e]) => (!state.filters.facility || (e.row.returnFacility || e.row.facility) === state.filters.facility) && (!state.filters.collector || e.row.dataCollector === state.filters.collector));
  }

  function renderReviewAdditions() {
    const content = document.getElementById(state.section + "Content");
    if (state.section === "overview") {
      content.insertAdjacentHTML("beforeend", panel("Fieldwork activity by day", '<p>Recorded events, not unique participants or completed forms. Maternal records have no approved event date.</p>' + chartCanvas("fieldworkTrend"), 12));
      const events = activityEvents(); const dates = unique(events.map(e => String(e.date).slice(0, 10))).sort();
      buildChart("fieldworkTrend", { type: "line", data: { labels: dates, datasets: ["Enrollment", "CRF", "Diary", "Distribution", "Return"].map((type, i) => ({ label: type, data: dates.map(day => events.filter(e => e.type === type && String(e.date).slice(0, 10) === day).length), borderColor: Object.values(COLORS)[i], tension: 0.1 })) } });
    }
    if (state.section === "sync") {
      const history = state.data.refreshHistory || [];
      content.insertAdjacentHTML("beforeend", panel("Refresh history and record counts", '<p>Study-wide successful publications; newest first. REDCap export rows can include repeating instruments and are not participant counts. History begins with this release.</p>' + table(["Published", "Main export rows", "Devices export rows", "Participants", "Diaries", "Distributions", "Returns"], history.map(r => [escapeHtml(formatDate(r.publishedAt, true)), number(r.main), number(r.devices), number(r.participants), number(r.diaries), number(r.distributions), number(r.returns)])), 12));
      const change = state.data.changeSummary;
      content.insertAdjacentHTML("beforeend", panel("What changed since the previous publication?", change ? table(["Measure", "Change"], Object.entries(change).map(([key, value]) => [escapeHtml(key), number(value)])) + '<p>Totals show net count differences. New and updated counts compare approved participant/diary dashboard fields by study ID and diary instance. They do not count edits to clinical fields outside the dashboard.</p>' : emptyState("A previous verified production publication is needed to calculate changes."), 12));
      const failureValue = state.refreshState.lastFailureAt;
      const failure = failureValue?.toDate ? failureValue.toDate().toISOString() : failureValue;
      if (failure) content.insertAdjacentHTML("beforeend", panel("Last refresh failure", '<p>' + escapeHtml(formatDate(failure, true)) + ' — the last verified snapshot was retained.</p>', 12));
    }
    if (state.section === "quality") {
      const rows = filteredParticipants().filter(r => !r.enrollmentComplete || !r.maternalRecordComplete || !r.physicalExamComplete || !r.dataCollector || r.dataCollector === "Unassigned");
      content.insertAdjacentHTML("beforeend", panel("Participant follow-up queue", table(["Study ID", "Facility", "Collector", "Action"], rows.map(r => [escapeHtml(r.studyId), escapeHtml(r.facility), escapeHtml(r.dataCollector), escapeHtml([!r.enrollmentComplete && "Complete enrollment", !r.maternalRecordComplete && "Complete maternal record", !r.physicalExamComplete && "Complete CRF", (!r.dataCollector || r.dataCollector === "Unassigned") && "Assign collector"].filter(Boolean).join("; "))])), 12));
    }
    if (state.section === "performance") {
      content.insertAdjacentHTML("beforeend", panel("Facility completion rates", '<p>Core completion: completed enrollment, maternal record and CRF forms / (3 × filtered participants). Diary completion: completed / recorded diaries. These rates describe selected records, not individual staff performance.</p>' + table(["Facility", "Core complete / expected", "Core rate", "Diaries complete / recorded", "Diary rate"], unique([...filteredParticipants(), ...filteredDiaries()].map(r => r.facility)).map(facility => {
        const p = filteredParticipants().filter(r => r.facility === facility); const d = filteredDiaries().filter(r => r.facility === facility);
        const n = p.reduce((s, r) => s + Number(!!r.enrollmentComplete) + Number(!!r.maternalRecordComplete) + Number(!!r.physicalExamComplete), 0); const c = d.filter(r => r.diaryComplete).length;
        return [escapeHtml(facility || "Unassigned"), n + " / " + p.length * 3, p.length ? number(percent(n, p.length * 3), 1) + "%" : "—", c + " / " + d.length, d.length ? number(percent(c, d.length), 1) + "%" : "—"];
      })), 12));
    }
    if (state.section === "devices") {
      const cutoff = state.filters.dateTo || String(state.data.fetchedAt).slice(0, 10);
      content.insertAdjacentHTML("beforeend", panel("Historical inventory as of " + cutoff, '<p>Latest dated event on or before the To date (or snapshot date). From date is ignored for this inventory. Facility and collector refer to that event. Same-day event order cannot be inferred; undated events are excluded. Return completeness is shown separately.</p>' + table(["Device set", "Last event", "Status", "Facility", "Collector", "Return completeness"], historicalDevices(cutoff).map(([id, e]) => [escapeHtml(id), escapeHtml(e.date), escapeHtml(e.type), escapeHtml(e.row.returnFacility || e.row.facility || "—"), escapeHtml(e.row.dataCollector || "—"), escapeHtml(e.type === "Returned" ? e.row.returnCompletenessStatus || "Unknown" : "—")])), 12));
    }
    if (state.section === "timeline") content.innerHTML = panel("Study activity timeline", '<p>Selected enrollment, CRF, diary and device events. Events reflect recorded dates; they do not imply form completion.</p>' + table(["Date", "Event", "Study ID / device set", "Facility", "Collector"], activityEvents().map(e => [escapeHtml(e.date), escapeHtml(e.type), escapeHtml(e.id), escapeHtml(e.facility), escapeHtml(e.collector)])), 12);
    enhanceTables();
  }

  function renderCurrentSection() {
    closeKpiDetails();
    if (!state.data) return;

    const renderers = {
      overview: renderOverview,
      recruitment: renderRecruitment,
      forms: renderForms,
      diary: renderDiary,
      devices: renderDevices,
      quality: renderQuality,
      sync: renderSync,
      performance: renderPerformance,
      timeline: () => {}
    };

    const render = renderers[state.section] || renderOverview;
    render();
    renderReviewAdditions();
    wireInteractiveRows();

    if (state.section === "performance") {
      wirePerformanceConfiguration();
    }
    const note = document.getElementById("filterScopeNote");
    if (note) note.textContent = state.section === "sync" ? "Sync status is study-wide." :
      state.section === "devices" ? "Dates select return/distribution events and the latest event for current inventory. Return window changes overdue status." :
      (state.filters.collector || state.filters.dateFrom || state.filters.dateTo) && ["overview","forms","diary","quality"].includes(state.section) ?
      "Diary completion uses recorded forms within these filters; planned lifetime diary targets cannot be allocated to individual dates or collectors." : "";
  }

  function wireInteractiveRows() {
    document
      .querySelectorAll(".dashboard-section.active-section tr[data-filter-facility], .dashboard-section.active-section tr[data-filter-collector]")
      .forEach((row) => {
        const facility = normalizeFilterValue(row.dataset.filterFacility);
        const collector = normalizeFilterValue(row.dataset.filterCollector);

        const represented = [
          facility ? ["facility", facility] : null,
          collector ? ["collector", collector] : null
        ].filter(Boolean);

        const representedFiltersAreActive =
          represented.length > 0 &&
          represented.every(([dimension, value]) =>
            sameFilterValue(state.filters[dimension], value)
          );

        row.classList.toggle("filter-row-active", representedFiltersAreActive);
        row.title = representedFiltersAreActive
          ? "Click again to remove this row filter"
          : "Click to filter the dashboard to this row";

        row.onclick = () => {
          const isSameSelection =
            represented.length > 0 &&
            represented.every(([dimension, value]) =>
              sameFilterValue(state.filters[dimension], value)
            );

          represented.forEach(([dimension, value]) => {
            state.filters[dimension] = isSameSelection ? "" : value;
          });

          syncFilterControls();
          renderActiveFilterSummary();
          renderCurrentSection();
        };
      });
  }

  function showSection(sectionId) {
    closeKpiDetails();
    state.section = sectionId;
    document.querySelectorAll(".dashboard-section").forEach((section) => {
      section.classList.toggle("active-section", section.id === sectionId);
    });
    document.querySelectorAll(".nav-item").forEach((button) => {
      const active = button.dataset.section === sectionId;
      button.classList.toggle("active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });
    renderCurrentSection();
  }

  function getFirestoreBridge() {
    try {
      if (
        window.parent &&
        window.parent !== window &&
        window.parent.nhrcFirestore &&
        typeof window.parent.nhrcFirestore.collection === "function"
      ) {
        return window.parent.nhrcFirestore;
      }
    } catch (error) {
      console.warn("Parent Firestore context is unavailable.", error);
    }

    if (
      window.nhrcFirestore &&
      typeof window.nhrcFirestore.collection === "function"
    ) {
      return window.nhrcFirestore;
    }

    throw new Error(
      "Open this dashboard through the signed-in NHRC Projects Dashboard."
    );
  }

  function configureRefreshControl() {
    if (!els.refreshButton) return;

    const allowed = canRefreshData();
    els.refreshButton.hidden = !allowed;

    if (!allowed) {
      return;
    }

    const cooldownRemaining = Math.max(
      0,
      state.refreshCooldownUntil - Date.now()
    );

    els.refreshButton.disabled =
      state.refreshInProgress || cooldownRemaining > 0;

    els.refreshButton.innerHTML = state.refreshInProgress
      ? '<span class="refresh-button-spinner" aria-hidden="true"></span><span>Refreshing data</span>'
      : '<span class="refresh-button-icon" aria-hidden="true">↻</span><span>Refresh data</span>';

    if (!state.refreshEndpoint) {
      els.refreshButton.title =
        "Configure the free manual refresh service URL in Performance & Targets.";
    } else if (cooldownRemaining > 0) {
      els.refreshButton.title =
        "A short refresh cooldown is active.";
    } else {
      els.refreshButton.title =
        "Fetch fresh REDCap data and update this dashboard.";
    }

    if (state.refreshCooldownTimer) {
      clearTimeout(state.refreshCooldownTimer);
      state.refreshCooldownTimer = null;
    }

    if (!state.refreshInProgress && cooldownRemaining > 0) {
      state.refreshCooldownTimer = setTimeout(() => {
        state.refreshCooldownTimer = null;
        configureRefreshControl();
      }, cooldownRemaining + 100);
    }
  }

  function setRefreshMessage(message = "", type = "") {
    if (!els.refreshStatusMessage) return;
    els.refreshStatusMessage.textContent = message;
    els.refreshStatusMessage.className =
      `refresh-status-message${type ? ` ${type}` : ""}`;
  }

  function formatRefreshElapsed(milliseconds) {
    const totalSeconds = Math.max(0, Math.floor(Number(milliseconds || 0) / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  function updateRefreshElapsed() {
    if (!els.refreshProgressElapsed || !state.refreshStartedAt) return;
    els.refreshProgressElapsed.textContent =
      formatRefreshElapsed(Date.now() - state.refreshStartedAt);
  }

  function updateRefreshProgress({
    title = "Refreshing Physio-HeMAB WP2",
    message = "Refreshing from REDCap…",
    stage = "Processing",
    status = "working"
  } = {}) {
    if (els.refreshProgressTitle) {
      els.refreshProgressTitle.textContent = title;
    }
    if (els.refreshProgressMessage) {
      els.refreshProgressMessage.textContent = message;
    }
    if (els.refreshProgressStage) {
      els.refreshProgressStage.textContent = stage;
    }
    if (els.refreshProgressOverlay) {
      els.refreshProgressOverlay.dataset.status = status;
    }
  }

  function showRefreshProgress() {
    if (!els.refreshProgressOverlay) return;

    state.refreshStartedAt = Date.now();

    updateRefreshProgress({
      title: "Refreshing Physio-HeMAB WP2",
      message: "Starting the REDCap refresh.",
      stage: "Starting",
      status: "working"
    });

    updateRefreshElapsed();

    if (state.refreshElapsedTimer) {
      clearInterval(state.refreshElapsedTimer);
    }

    state.refreshElapsedTimer = setInterval(updateRefreshElapsed, 1000);

    els.refreshProgressOverlay.classList.remove("hidden");
    els.refreshProgressOverlay.setAttribute("aria-hidden", "false");
  }

  function hideRefreshProgress() {
    if (state.refreshElapsedTimer) {
      clearInterval(state.refreshElapsedTimer);
      state.refreshElapsedTimer = null;
    }

    state.refreshStartedAt = 0;

    if (els.refreshProgressOverlay) {
      els.refreshProgressOverlay.classList.add("hidden");
      els.refreshProgressOverlay.setAttribute("aria-hidden", "true");
      els.refreshProgressOverlay.dataset.status = "";
    }
  }

  function showDashboardToast(icon, title, text) {
    try {
      window.parent?.NHRCUI?.showToast?.(icon, title, text, { timer: 3600 });
    } catch (error) {
      console.debug("Parent dashboard toast is unavailable.", error);
    }
  }

  function isVerifiedProductionSnapshot(snapshot) {
    return snapshot?.sourceStatus?.main?.verified === true && Number(snapshot.sourceStatus.main.pid) === 115 &&
      snapshot.sourceStatus.main.sourceHost === "redcap.uk-halle.de" &&
      snapshot?.sourceStatus?.devices?.verified === true && Number(snapshot.sourceStatus.devices.pid) === 116 &&
      snapshot.sourceStatus.devices.sourceHost === "redcap.uk-halle.de";
  }

  function applyProjectSnapshot(snapshot) {
    if (!snapshot.exists) {
      throw new Error(
        "Physio-HeMAB WP2 has not been published to the NHRC dashboard yet."
      );
    }

    const projectData = snapshot.data() || {};
    const publishedSnapshot = projectData.wp2Snapshot || null;

    state.refreshEndpoint = String(
      projectData.wp2RefreshEndpoint || ""
    ).trim();
    state.refreshState = projectData.wp2RefreshState || {};

    if (!isVerifiedProductionSnapshot(publishedSnapshot)) {
      closeKpiDetails();
      state.data = null;
      ["overview", "recruitment", "forms", "diary", "devices", "quality", "sync", "performance"].forEach(section => {
        const content = document.getElementById(section + "Content");
        if (content) content.replaceChildren();
      });
      configureRefreshControl();
      renderFreshness();
      throw new Error("Production REDCap data not yet verified. Test data is not displayed. Ask the administrator to configure the production API and refresh.");
    }

    state.data = publishedSnapshot
      ? {
          ...publishedSnapshot,
          config: {
            ...(publishedSnapshot.config || {}),
            ...(projectData.wp2Config || {})
          }
        }
      : null;

    if (!state.data || !Array.isArray(state.data.participants)) {
      throw new Error(
        "No current Physio-HeMAB dashboard snapshot is available."
      );
    }

    populateFilters();
    renderFreshness();
    renderActiveFilterSummary();
    renderCurrentSection();
    configureRefreshControl();
    els.errorPanel.classList.add("hidden");
  }

  async function loadDashboard(showLoading = false) {
    if (showLoading) {
      els.loading.classList.remove("hidden");
    }

    els.errorPanel.classList.add("hidden");

    try {
      const firestore = getFirestoreBridge();
      const snapshot = await firestore
        .collection("projects")
        .doc("physio-hemab-wp2")
        .get();

      applyProjectSnapshot(snapshot);
    } catch (error) {
      console.error("Physio-HeMAB WP2 dashboard load failed", error);
      els.errorMessage.textContent =
        error?.message ||
        "The Physio-HeMAB dashboard snapshot could not be retrieved.";
      els.errorPanel.classList.remove("hidden");
      els.liveStatus.innerHTML =
        '<span class="status-dot status-bad"></span><span>Data unavailable</span>';
    } finally {
      els.loading.classList.add("hidden");
    }
  }

  function sleep(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  async function waitForPublishedRefresh(previousFetchedAt, previousFailureAt) {
    const firestore = getFirestoreBridge();
    const projectRef = firestore
      .collection("projects")
      .doc("physio-hemab-wp2");

    updateRefreshProgress({
      title: "Refresh in progress",
      message: "The refresh has started. Waiting for the updated dashboard snapshot.",
      stage: "Workflow running",
      status: "working"
    });

    for (let attempt = 0; attempt < 180; attempt += 1) {
      await sleep(4000);

      if (attempt === 5) {
        updateRefreshProgress({
          title: "Refresh in progress",
          message: "REDCap data is still being processed. The dashboard will update automatically when the new snapshot is ready.",
          stage: "Processing data",
          status: "working"
        });
      } else if (attempt === 18) {
        updateRefreshProgress({
          title: "Refresh in progress",
          message: "The refresh is still running. Waiting for the latest completed snapshot to be published.",
          stage: "Waiting for snapshot",
          status: "working"
        });
      } else if (attempt === 60) {
        updateRefreshProgress({
          title: "Refresh still running",
          message: "The data workflow is taking longer than usual, but the dashboard is continuing to wait for completion.",
          stage: "Processing data",
          status: "working"
        });
      }

      const snapshot = await projectRef.get();
      if (!snapshot.exists) continue;

      const projectData = snapshot.data() || {};
      const nextFetchedAt =
        projectData.wp2Snapshot?.fetchedAt || "";
      const refreshState = projectData.wp2RefreshState || {};
      if (refreshState.status === "failed" && refreshState.lastFailureAt && refreshState.lastFailureAt !== previousFailureAt) {
        state.refreshState = refreshState;
        throw new Error("REDCap refresh failed. The previous verified snapshot has been retained. Contact the administrator.");
      }

      if (
        nextFetchedAt &&
        nextFetchedAt !== previousFetchedAt && isVerifiedProductionSnapshot(projectData.wp2Snapshot)
      ) {
        updateRefreshProgress({
          title: "Refresh complete",
          message: "The latest REDCap snapshot has been published and is now being displayed.",
          stage: "Complete",
          status: "success"
        });

        applyProjectSnapshot(snapshot);
        return true;
      }
    }

    return false;
  }

  async function refreshDataFromRedcap() {
    if (!canRefreshData() || state.refreshInProgress) {
      return;
    }

    if (!state.refreshEndpoint) {
      setRefreshMessage(
        "Refresh service is not configured yet. Add its URL in Performance & Targets.",
        "warning"
      );
      configureRefreshControl();
      return;
    }

    const cooldownRemaining = state.refreshCooldownUntil - Date.now();
    if (cooldownRemaining > 0) {
      setRefreshMessage(
        "Please wait briefly before requesting another refresh.",
        "warning"
      );
      configureRefreshControl();
      return;
    }

    const parentFirebase = window.parent?.firebase || window.firebase;
    const currentUser = parentFirebase?.auth?.()?.currentUser;

    if (!currentUser) {
      setRefreshMessage(
        "Your login session is not available. Sign in again and retry.",
        "error"
      );
      return;
    }

    const previousFetchedAt = state.data?.fetchedAt || "";
    const previousFailureAt = state.refreshState?.lastFailureAt || "";
    state.refreshInProgress = true;
    showRefreshProgress();
    configureRefreshControl();
    setRefreshMessage("Refreshing from REDCap…", "working");
    els.liveStatus.innerHTML =
      '<span class="status-dot status-loading"></span><span>Refreshing from REDCap…</span>';

    try {
      updateRefreshProgress({
        title: "Authorising refresh",
        message: "Checking your session before starting the REDCap refresh.",
        stage: "Authorising",
        status: "working"
      });

      const idToken = await currentUser.getIdToken(true);
      const endpoint = state.refreshEndpoint.replace(/\/+$/, "");

      updateRefreshProgress({
        title: "Starting refresh",
        message: "Submitting the refresh request to the protected data service.",
        stage: "Starting workflow",
        status: "working"
      });

      const response = await fetch(`${endpoint}/refresh`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${idToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          project: "physio-hemab-wp2"
        })
      });

      let payload = {};
      try {
        payload = await response.json();
      } catch (error) {
        payload = {};
      }

      if (response.status === 409) {
        const retryAfterSeconds = Math.max(
          30,
          Number(payload.retryAfterSeconds || 60)
        );
        state.refreshCooldownUntil =
          Date.now() + retryAfterSeconds * 1000;
        throw new Error(
          payload.error || "A refresh is already running. Please try again shortly."
        );
      }

      if (!response.ok || payload.accepted !== true) {
        throw new Error(
          payload.error ||
          "The refresh service could not start the REDCap refresh."
        );
      }

      const cooldownSeconds = Math.max(
        60,
        Number(payload.cooldownSeconds || 120)
      );
      state.refreshCooldownUntil =
        Date.now() + cooldownSeconds * 1000;

      const updated = await waitForPublishedRefresh(previousFetchedAt, previousFailureAt);

      if (updated) {
        setRefreshMessage(
          `Last refreshed: ${formatDate(state.data?.fetchedAt, true)}`,
          "success"
        );
        showDashboardToast(
          "success",
          "Data refresh complete",
          "The latest Physio-HeMAB WP2 data is now available."
        );
        await sleep(750);
      } else {
        updateRefreshProgress({
          title: "Refresh still processing",
          message: "The refresh is taking longer than expected. The latest completed snapshot will remain visible.",
          stage: "Refresh running",
          status: "warning"
        });

        await loadDashboard(false);
        setRefreshMessage(
          "Refresh started successfully but is taking longer than expected. The latest completed snapshot is shown.",
          "warning"
        );
        showDashboardToast(
          "warning",
          "Refresh is still processing",
          "The latest completed snapshot remains visible while the refresh continues."
        );
        await sleep(900);
      }
    } catch (error) {
      console.error("Physio-HeMAB manual REDCap refresh failed", error);

      const message =
        error?.message || "The REDCap refresh could not be completed.";

      updateRefreshProgress({
        title: "Refresh could not complete",
        message,
        stage: "Attention required",
        status: "error"
      });

      setRefreshMessage(message, "error");
      showDashboardToast("error", "Data refresh unsuccessful", message);
      renderFreshness();
      await sleep(1000);
    } finally {
      state.refreshInProgress = false;
      hideRefreshProgress();
      configureRefreshControl();
    }
  }

  function clearFilters() {
    state.filters = {
      facility: "",
      collector: "",
      dateFrom: "",
      dateTo: ""
    };
    state.returnWindowDays = defaultReturnWindowDays();
    syncFilterControls();
    renderActiveFilterSummary();
    renderCurrentSection();
  }

  document.querySelectorAll(".nav-item").forEach((button) => {
    button.addEventListener("click", () => showSection(button.dataset.section));
  });

  [["facility", els.facilityFilter], ["collector", els.collectorFilter], ["dateFrom", els.dateFromFilter], ["dateTo", els.dateToFilter]].forEach(([dimension, control]) => {
    control.addEventListener("change", () => setDimensionFilter(dimension, control.value));
  });

  els.returnWindowFilter.addEventListener("change", () => {
    state.returnWindowDays = Number(els.returnWindowFilter.value) || defaultReturnWindowDays();
    syncFilterControls();
    renderActiveFilterSummary();
    renderCurrentSection();
  });

  document.getElementById("clearFiltersBtn").addEventListener("click", clearFilters);
  els.clearAllActiveFiltersBtn?.addEventListener("click", clearFilters);
  els.refreshButton?.addEventListener("click", refreshDataFromRedcap);
  document.getElementById("retryDashboardBtn").addEventListener("click", () => loadDashboard(true));

  configureRefreshControl();
  loadDashboard(true);
})();
