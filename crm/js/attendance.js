// Webnocks Attendance Suite: VIP Final Edition (Clear Break Banner, Smart 9h Warning, Crisp Watch, 1/day Lock, Donut & CSV)
import { db } from "./firebase-config.js";
import { logActivity } from "./auth.js";
import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  doc,
  query,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LATE_CUTOFF_HOUR = 10;
const LATE_CUTOFF_MINUTE = 15;
const SHIFT_TARGET_MINUTES = 9 * 60;
const DAILY_BREAK_QUOTA_MINUTES = 60;

const BREAK_LABELS = {
  bio_break: "Bio Break",
  meeting_break: "Meeting Break",
  tea_break: "Tea Break"
};

const BREAK_COLORS = {
  bio_break: "#2563eb",
  meeting_break: "#7c3aed",
  tea_break: "#d97706"
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeCsvCell(value) {
  const str = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

function getTodayKey(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getCurrentMonthKey(dateObj = new Date()) {
  return getTodayKey(dateObj).slice(0, 7);
}

function isLateCheckIn(dateObj) {
  const hrs = dateObj.getHours();
  const mins = dateObj.getMinutes();
  return hrs > LATE_CUTOFF_HOUR || (hrs === LATE_CUTOFF_HOUR && mins > LATE_CUTOFF_MINUTE);
}

function toDateSafe(value) {
  if (!value) return null;
  const dt = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function formatTimeSafe(value) {
  const dt = toDateSafe(value);
  if (!dt) return "-";
  return dt.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}

function formatDurationHm(totalMinutes) {
  const mins = Math.max(0, Math.round(Number(totalMinutes || 0)));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

function formatElapsedHms(startMs, endMs = Date.now()) {
  if (!startMs) return "00:00:00";
  const sec = Math.max(0, Math.floor((endMs - startMs) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function getBreakBreakdownForUserDate(breaks, userId, dateKey, nowMs = Date.now()) {
  let bio = 0;
  let meeting = 0;
  let tea = 0;

  for (const b of breaks) {
    if (b.userId !== userId || b.dateKey !== dateKey) continue;
    let mins = 0;
    if (b.status === "active") {
      const start = toDateSafe(b.startAt);
      if (start) mins = Math.max(0, (nowMs - start.getTime()) / 60000);
    } else {
      mins = Number(b.durationMinutes || 0);
    }

    if (b.breakType === "bio_break") bio += mins;
    else if (b.breakType === "meeting_break") meeting += mins;
    else if (b.breakType === "tea_break") tea += mins;
  }

  return {
    bio: Math.round(bio),
    meeting: Math.round(meeting),
    tea: Math.round(tea),
    total: Math.round(bio + meeting + tea)
  };
}

function getRecordMetrics(record, breaks, nowMs = Date.now()) {
  const todayKey = getTodayKey(new Date(nowMs));
  const start = toDateSafe(record.checkInAt);
  const end = toDateSafe(record.checkOutAt) || (record.dateKey === todayKey ? new Date(nowMs) : null);

  let grossMinutes = 0;
  if (start && end) {
    const diff = Math.max(0, (end.getTime() - start.getTime()) / 60000);
    grossMinutes = Math.min(diff, 16 * 60);
  }

  const breakdown = getBreakBreakdownForUserDate(breaks, record.userId, record.dateKey, nowMs);
  const netMinutes = Math.max(0, grossMinutes - breakdown.total);
  const overtimeMinutes = Math.max(0, netMinutes - SHIFT_TARGET_MINUTES);
  const shortfallMinutes = Math.max(0, SHIFT_TARGET_MINUTES - netMinutes);
  const isCompleted = Boolean(record.checkOutAt);
  const isUnder9h = isCompleted && netMinutes < SHIFT_TARGET_MINUTES;

  return {
    grossMinutes: Math.round(grossMinutes),
    netMinutes: Math.round(netMinutes),
    overtimeMinutes: Math.round(overtimeMinutes),
    shortfallMinutes: Math.round(shortfallMinutes),
    isCompleted,
    isUnder9h,
    breakdown
  };
}

function calculateWorkedMinutes(records, breaks, nowMs = Date.now()) {
  let grossMinutes = 0;
  let breakMinutes = 0;
  let netMinutes = 0;
  let overtimeMinutes = 0;
  let under9hCount = 0;

  for (const r of records) {
    const m = getRecordMetrics(r, breaks, nowMs);
    grossMinutes += m.grossMinutes;
    breakMinutes += m.breakdown.total;
    netMinutes += m.netMinutes;
    overtimeMinutes += m.overtimeMinutes;
    if (m.isUnder9h) under9hCount += 1;
  }

  return { grossMinutes, breakMinutes, netMinutes, overtimeMinutes, under9hCount };
}

function buildMonthlySummaryRows(records, allBreaks, nameMap) {
  const byUser = new Map();

  for (const r of records) {
    const uid = r.userId || "unknown";
    if (!byUser.has(uid)) {
      byUser.set(uid, {
        name: nameMap.get(uid) || uid,
        days: 0,
        late: 0,
        wfhDays: 0,
        under9h: 0,
        netMinutes: 0,
        overtimeMinutes: 0,
        bio: 0,
        meeting: 0,
        tea: 0
      });
    }
    const row = byUser.get(uid);
    const m = getRecordMetrics(r, allBreaks);
    row.days += 1;
    if (r.isLate) row.late += 1;
    if (r.workMode === "WFH") row.wfhDays += 1;
    if (m.isUnder9h) row.under9h += 1;
    row.netMinutes += m.netMinutes;
    row.overtimeMinutes += m.overtimeMinutes;
    row.bio += m.breakdown.bio;
    row.meeting += m.breakdown.meeting;
    row.tea += m.breakdown.tea;
  }

  return [...byUser.values()].sort((a, b) => b.netMinutes - a.netMinutes);
}

function buildDonutChartHtml({ netMinutes, bioMinutes, meetingMinutes, teaMinutes, periodLabel }) {
  const radius = 58;
  const circumference = 2 * Math.PI * radius;

  const segments = [
    { label: "Net Work", minutes: netMinutes, color: "#0f766e" },
    { label: "Bio Break", minutes: bioMinutes, color: BREAK_COLORS.bio_break },
    { label: "Meeting Break", minutes: meetingMinutes, color: BREAK_COLORS.meeting_break },
    { label: "Tea Break", minutes: teaMinutes, color: BREAK_COLORS.tea_break }
  ];

  const total = segments.reduce((sum, s) => sum + s.minutes, 0);

  if (total <= 0) {
    return `
      <div style="display:flex;align-items:center;gap:24px;flex-wrap:wrap;padding:12px 0;">
        <svg width="156" height="156" viewBox="0 0 156 156">
          <circle cx="78" cy="78" r="${radius}" fill="none" stroke="#e2e8f0" stroke-width="18" />
          <text x="78" y="74" text-anchor="middle" font-size="18" font-weight="700" fill="#0f172a">0h 00m</text>
          <text x="78" y="96" text-anchor="middle" font-size="11" fill="#64748b">${escapeHtml(periodLabel)}</text>
        </svg>
        <div class="muted-text">Check in or log a break to populate the Webnocks donut breakdown.</div>
      </div>
    `;
  }

  let offset = 0;
  const circlesHtml = segments
    .filter((s) => s.minutes > 0)
    .map((s) => {
      const length = (s.minutes / total) * circumference;
      const circle = `
        <circle
          cx="78"
          cy="78"
          r="${radius}"
          fill="none"
          stroke="${s.color}"
          stroke-width="18"
          stroke-dasharray="${length.toFixed(2)} ${(circumference - length).toFixed(2)}"
          stroke-dashoffset="${(-offset).toFixed(2)}"
          transform="rotate(-90 78 78)"
        />
      `;
      offset += length;
      return circle;
    })
    .join("");

  const legendHtml = segments
    .map((s) => {
      const pct = Math.round((s.minutes / total) * 100);
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;padding:8px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;min-width:190px;">
          <span style="display:flex;align-items:center;gap:8px;font-size:13px;color:#0f172a;">
            <span style="width:10px;height:10px;border-radius:50%;background:${s.color};display:inline-block;"></span>
            ${escapeHtml(s.label)}
          </span>
          <strong style="font-size:13px;color:#334155;">${formatDurationHm(s.minutes)} (${pct}%)</strong>
        </div>
      `;
    })
    .join("");

  return `
    <div style="display:flex;align-items:center;gap:28px;flex-wrap:wrap;padding:10px 0;">
      <svg width="156" height="156" viewBox="0 0 156 156" style="flex-shrink:0;">
        <circle cx="78" cy="78" r="${radius}" fill="none" stroke="#f1f5f9" stroke-width="18" />
        ${circlesHtml}
        <text x="78" y="74" text-anchor="middle" font-size="16" font-weight="700" fill="#0f172a">${escapeHtml(formatDurationHm(netMinutes))}</text>
        <text x="78" y="95" text-anchor="middle" font-size="11" fill="#64748b">Net Work</text>
      </svg>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;flex:1;">
        ${legendHtml}
      </div>
    </div>
  `;
}

export async function render({ container, actionsEl, user, profile }) {
  const role = String(profile.role || "employee").toLowerCase();
  const isStaff = role === "admin" || role === "management";
  let selectedMonth = getCurrentMonthKey();
  let showAllMonths = false;
  let workMode = "Office";
  let liveTimerId = null;
  let isDisposed = false;

  const cleanup = () => {
    isDisposed = true;
    if (liveTimerId) {
      clearInterval(liveTimerId);
      liveTimerId = null;
    }
  };

  const setNotice = (message, isError = false) => {
    const noticeEl = document.getElementById("attNoticeBanner");
    if (!noticeEl) return;
    noticeEl.textContent = message;
    noticeEl.style.display = message ? "block" : "none";
    noticeEl.style.color = isError ? "#991b1b" : "#0f766e";
    noticeEl.style.background = isError ? "#fef2f2" : "#f0fdfa";
    noticeEl.style.borderColor = isError ? "#fca5a5" : "#99f6e4";
  };

  const loadAttendance = async () => {
    if (isDisposed) return;
    if (liveTimerId) {
      clearInterval(liveTimerId);
      liveTimerId = null;
    }

    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading Webnocks attendance suite...</p></section>`;

    const recordsQuery = isStaff
      ? collection(db, "attendance")
      : query(collection(db, "attendance"), where("userId", "==", user.uid));

    const correctionsQuery = isStaff
      ? collection(db, "attendanceCorrections")
      : query(collection(db, "attendanceCorrections"), where("userId", "==", user.uid));

    const breaksQuery = isStaff
      ? collection(db, "attendanceBreaks")
      : query(collection(db, "attendanceBreaks"), where("userId", "==", user.uid));

    let recSnap;
    let corrSnap;
    let breakSnap;
    let usersSnap = { docs: [] };

    try {
      [recSnap, corrSnap, breakSnap, usersSnap] = await Promise.all([
        getDocs(recordsQuery),
        getDocs(correctionsQuery),
        getDocs(breaksQuery),
        isStaff ? getDocs(collection(db, "users")) : Promise.resolve({ docs: [] })
      ]);
    } catch (err) {
      if (isDisposed) return;
      container.innerHTML = `
        <section class="glass-card p-24">
          <h3>Attendance Unavailable</h3>
          <p class="text-danger mt-8">${escapeHtml(err?.message || "Failed to load attendance records.")}</p>
          <button type="button" id="attRetryBtn" class="btn-primary mt-12">Retry</button>
        </section>
      `;
      document.getElementById("attRetryBtn")?.addEventListener("click", loadAttendance, { once: true });
      return;
    }

    if (isDisposed) return;

    const nameMap = new Map(
      usersSnap.docs.map((d) => [d.id, d.data().fullName || d.data().email || d.id])
    );
    nameMap.set(user.uid, profile.fullName || user.email || nameMap.get(user.uid) || user.uid);

    const allRecords = recSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const records = allRecords
      .filter((r) => showAllMonths || (r.dateKey || "").startsWith(selectedMonth))
      .sort((a, b) => (b.dateKey || "").localeCompare(a.dateKey || "") || (toDateSafe(b.checkInAt)?.getTime() || 0) - (toDateSafe(a.checkInAt)?.getTime() || 0));

    const corrections = corrSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.dateKey || "").localeCompare(a.dateKey || ""));

    const allBreaks = breakSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const breaks = allBreaks
      .filter((b) => showAllMonths || (b.dateKey || "").startsWith(selectedMonth))
      .sort((a, b) => (toDateSafe(b.startAt)?.getTime() || 0) - (toDateSafe(a.startAt)?.getTime() || 0));

    const todayKey = getTodayKey();
    const todayRecord = allRecords.find((r) => r.userId === user.uid && r.dateKey === todayKey);
    const hasCheckedIn = Boolean(todayRecord?.checkInAt);
    const hasCheckedOut = Boolean(todayRecord?.checkOutAt);
    const isShiftRunning = hasCheckedIn && !hasCheckedOut;

    const activeBreak = isShiftRunning
      ? allBreaks.find((b) => b.userId === user.uid && b.dateKey === todayKey && b.status === "active") || null
      : null;

    const nowMs = Date.now();
    const activeBreakElapsedMins = activeBreak
      ? Math.max(0, Math.round((nowMs - (toDateSafe(activeBreak.startAt)?.getTime() || nowMs)) / 60000))
      : 0;

    const sumBreakType = (typeKey) => {
      const saved = breaks
        .filter((b) => b.breakType === typeKey && b.status !== "active")
        .reduce((s, b) => s + Number(b.durationMinutes || 0), 0);
      const liveAdd = activeBreak && activeBreak.breakType === typeKey && (showAllMonths || todayKey.startsWith(selectedMonth))
        ? activeBreakElapsedMins
        : 0;
      return saved + liveAdd;
    };

    const bioMinutes = sumBreakType("bio_break");
    const meetingMinutes = sumBreakType("meeting_break");
    const teaMinutes = sumBreakType("tea_break");

    const timing = calculateWorkedMinutes(records, allBreaks, nowMs);
    const lateCount = records.filter((r) => r.isLate).length;
    const quotaPct = Math.min(100, Math.round((timing.breakMinutes / DAILY_BREAK_QUOTA_MINUTES) * 100));

    const todayMetrics = todayRecord ? getRecordMetrics(todayRecord, allBreaks, nowMs) : null;
    const todayRemaining9h = todayMetrics ? Math.max(0, SHIFT_TARGET_MINUTES - todayMetrics.netMinutes) : SHIFT_TARGET_MINUTES;
    const todayPct9h = todayMetrics ? Math.min(100, Math.round((todayMetrics.netMinutes / SHIFT_TARGET_MINUTES) * 100)) : 0;

    const shiftPillText = activeBreak
      ? `${BREAK_LABELS[activeBreak.breakType] || "Break"} Active`
      : isShiftRunning
        ? `Live 9h (${todayRecord.workMode || "Office"})`
        : hasCheckedOut
          ? "Shift Done"
          : "Not Punched";

    const shiftDotColor = activeBreak
      ? "#d97706"
      : isShiftRunning
        ? "#16a34a"
        : hasCheckedOut
          ? "#0f766e"
          : "#94a3b8";

    const checkInMs = toDateSafe(todayRecord?.checkInAt)?.getTime() || 0;
    const checkOutMs = toDateSafe(todayRecord?.checkOutAt)?.getTime() || 0;
    const activeBreakStartMs = toDateSafe(activeBreak?.startAt)?.getTime() || 0;

    const initialClockText = activeBreak
      ? formatElapsedHms(activeBreakStartMs, nowMs)
      : isShiftRunning
        ? formatElapsedHms(checkInMs, nowMs)
        : hasCheckedOut
          ? formatElapsedHms(checkInMs, checkOutMs)
          : "00:00:00";

    actionsEl.innerHTML = `
      <div id="liveShiftPill" style="display:inline-flex;align-items:center;gap:8px;padding:6px 12px;border-radius:999px;background:${activeBreak ? "#fef3c7" : "#f1f5f9"};border:1px solid ${activeBreak ? "#f59e0b" : "#cbd5e1"};font-size:12px;font-weight:600;color:#0f172a;white-space:nowrap;flex-shrink:0;">
        <span style="width:8px;height:8px;border-radius:50%;background:${shiftDotColor};display:inline-block;"></span>
        <span>${escapeHtml(shiftPillText)}</span>
        <span id="liveShiftClock" style="font-family:monospace;font-variant-numeric:tabular-nums;color:#0f172a;background:#ffffff;padding:2px 7px;border-radius:999px;border:1px solid #e2e8f0;">${escapeHtml(initialClockText)}</span>
      </div>
      <select id="attWorkModeSelect" class="input-field input-sm" style="width:auto;flex-shrink:0;" ${hasCheckedIn ? "disabled" : ""}>
        <option value="Office" ${workMode === "Office" ? "selected" : ""}>Office</option>
        <option value="WFH" ${workMode === "WFH" ? "selected" : ""}>WFH</option>
      </select>
      <input id="attMonthFilter" type="month" class="input-field input-sm" style="width:auto;flex-shrink:0;" value="${escapeHtml(selectedMonth)}" ${showAllMonths ? "disabled" : ""} />
      <button type="button" id="attAllMonthsBtn" class="btn-ghost" style="white-space:nowrap;flex-shrink:0;">${showAllMonths ? "Month View" : "All Months"}</button>
      <button type="button" id="attExportCsvBtn" class="btn-ghost" style="white-space:nowrap;flex-shrink:0;">Export Report</button>
      ${
        !hasCheckedIn
          ? `<button type="button" id="attCheckInBtn" class="btn-primary" style="white-space:nowrap;flex-shrink:0;">Check In</button>`
          : isShiftRunning
            ? `
              <span class="badge status-active" style="padding:8px 12px;white-space:nowrap;flex-shrink:0;">Checked In</span>
              <button type="button" id="attCheckOutBtn" class="btn-primary" style="background:#dc2626;border-color:#dc2626;white-space:nowrap;flex-shrink:0;">Check Out</button>
            `
            : `<span class="badge status-active" style="padding:8px 12px;white-space:nowrap;flex-shrink:0;">Day Locked</span>`
      }
    `;

    const lastCandidatePool = records.length > 0 ? records : allRecords;
    const lastRecord = [...lastCandidatePool].sort(
      (a, b) => (b.dateKey || "").localeCompare(a.dateKey || "") || (toDateSafe(b.checkInAt)?.getTime() || 0) - (toDateSafe(a.checkInAt)?.getTime() || 0)
    )[0] || null;

    const lastMetrics = lastRecord ? getRecordMetrics(lastRecord, allBreaks, nowMs) : null;
    const lastMemberName = lastRecord ? (nameMap.get(lastRecord.userId) || lastRecord.userId) : "-";
    const monthlySummary = buildMonthlySummaryRows(records, allBreaks, nameMap);
    const periodLabel = showAllMonths ? "All Months" : selectedMonth;

    const showRedWarning = Boolean(todayMetrics?.isCompleted && todayMetrics?.isUnder9h);
    const warningMessage = todayMetrics?.isCompleted && todayMetrics?.isUnder9h
      ? `Completed shift net time is ${formatDurationHm(todayMetrics.netMinutes)}, which is ${formatDurationHm(todayMetrics.shortfallMinutes)} short of the 9h 00m requirement.`
      : "";

    const canStartBreak = isShiftRunning && !activeBreak;
    const canEndBreak = isShiftRunning && Boolean(activeBreak);

    container.innerHTML = `
      <div id="attNoticeBanner" style="display:none;padding:12px 16px;border-radius:12px;border:1px solid #99f6e4;font-size:13px;font-weight:600;margin-bottom:14px;"></div>

      ${
        showRedWarning
          ? `
            <section style="padding:14px 18px;border-radius:14px;background:#fef2f2;border:1px solid #f87171;color:#991b1b;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px;">
              <div>
                <strong style="font-size:14px;">9-Hour Shift Warning</strong>
                <div style="font-size:13px;margin-top:2px;">${escapeHtml(warningMessage)}</div>
              </div>
              <span class="badge" style="background:#dc2626;color:#fff;">Under 9h</span>
            </section>
          `
          : ""
      }

      ${
        activeBreak
          ? `
            <section style="padding:14px 18px;border-radius:14px;background:#fffbeb;border:1px solid #f59e0b;color:#92400e;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px;">
              <div>
                <strong style="font-size:14px;">${escapeHtml(BREAK_LABELS[activeBreak.breakType] || "Break")} In Progress</strong>
                <div style="font-size:13px;margin-top:2px;">Started at ${escapeHtml(formatTimeSafe(activeBreak.startAt))} · Click End Break when you return to your shift.</div>
              </div>
              <button type="button" id="bannerEndBreakBtn" class="btn-primary" style="background:#d97706;border-color:#d97706;">End Break</button>
            </section>
          `
          : ""
      }

      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">9h Live Shift Progress</div>
          <div class="stat-value" id="liveNetHours">${escapeHtml(todayMetrics ? formatDurationHm(todayMetrics.netMinutes) : formatDurationHm(timing.netMinutes))}</div>
          <div class="stat-meta" id="live9hMeta">${todayMetrics ? `${todayPct9h}% of 9h target · ${formatDurationHm(todayRemaining9h)} left` : `Target: 9h 00m (Any login time)`}</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Overtime &amp; Punctuality</div>
          <div class="stat-value">${escapeHtml(formatDurationHm(timing.overtimeMinutes))}</div>
          <div class="stat-meta">${timing.under9hCount} under-9h completed · ${lateCount} late marks</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Break Quota (1h Target)</div>
          <div class="stat-value">${escapeHtml(formatDurationHm(timing.breakMinutes))}</div>
          <div class="stat-meta">${quotaPct}% of ${DAILY_BREAK_QUOTA_MINUTES}m (1h) quota · ${breaks.length} logs</div>
        </article>
      </section>

      <section class="glass-card p-24 mt-20">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <div>
            <h3>Last Attendance &amp; Shift Breakdown</h3>
            <p class="muted-text" style="margin-top:4px;">Once-per-day punch policy · 9h net shift target · 1h break allowance</p>
          </div>
          ${
            lastRecord
              ? `<span class="badge ${lastMetrics?.isUnder9h ? "" : lastRecord.isLate ? "status-pending" : "status-active"}" style="${lastMetrics?.isUnder9h ? "background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;" : ""}">${lastMetrics?.isUnder9h ? "Under 9h" : lastRecord.isLate ? "Late Punch" : "On Time"}</span>`
              : ""
          }
        </div>
        ${
          lastRecord && lastMetrics
            ? `
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-top:16px;">
                <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
                  <div class="muted-text" style="font-size:12px;">Member &amp; Date</div>
                  <div style="font-weight:700;margin-top:4px;">${escapeHtml(lastMemberName)}</div>
                  <div class="muted-text" style="font-size:12px;">${escapeHtml(lastRecord.dateKey || "-")} · ${escapeHtml(lastRecord.workMode || "Office")}</div>
                </div>
                <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
                  <div class="muted-text" style="font-size:12px;">Punch In / Out</div>
                  <div style="font-weight:700;margin-top:4px;">${escapeHtml(formatTimeSafe(lastRecord.checkInAt))} → ${escapeHtml(formatTimeSafe(lastRecord.checkOutAt))}</div>
                  <div class="muted-text" style="font-size:12px;">Gross: ${escapeHtml(formatDurationHm(lastMetrics.grossMinutes))}</div>
                </div>
                <div style="padding:12px 14px;background:${lastMetrics.isUnder9h ? "#fef2f2" : "#f8fafc"};border:1px solid ${lastMetrics.isUnder9h ? "#fca5a5" : "#e2e8f0"};border-radius:12px;">
                  <div class="muted-text" style="font-size:12px;">Net Worked (Target 9h)</div>
                  <div style="font-weight:700;margin-top:4px;color:${lastMetrics.isUnder9h ? "#dc2626" : "#0f766e"};">${escapeHtml(formatDurationHm(lastMetrics.netMinutes))}</div>
                  <div class="muted-text" style="font-size:12px;">${lastMetrics.isUnder9h ? `Short: ${escapeHtml(formatDurationHm(lastMetrics.shortfallMinutes))}` : `OT: ${escapeHtml(formatDurationHm(lastMetrics.overtimeMinutes))}`}</div>
                </div>
                <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
                  <div class="muted-text" style="font-size:12px;">Breaks Taken</div>
                  <div style="font-weight:700;margin-top:4px;">${lastMetrics.breakdown.total} min / 60m</div>
                  <div class="muted-text" style="font-size:12px;">Bio ${lastMetrics.breakdown.bio}m · Meet ${lastMetrics.breakdown.meeting}m · Tea ${lastMetrics.breakdown.tea}m</div>
                </div>
              </div>
            `
            : `<div class="muted-text mt-12">No previous attendance record available yet.</div>`
        }
      </section>

      <section class="glass-card p-24 mt-20">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <div>
            <h3>Webnocks Attendance &amp; Break Donut</h3>
            <p class="muted-text" style="margin-top:4px;">${activeBreak ? `Currently on ${BREAK_LABELS[activeBreak.breakType] || "Break"}` : isShiftRunning ? "Shift active · breaks enabled" : "Breaks are available only during an active shift"} (${escapeHtml(periodLabel)})</p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <select id="breakTypeSelect" class="input-field input-sm" ${canStartBreak ? "" : "disabled"}>
              <option value="bio_break">Bio Break</option>
              <option value="meeting_break">Meeting Break</option>
              <option value="tea_break">Tea Break</option>
            </select>
            <button type="button" id="startBreakBtn" class="btn-primary" ${canStartBreak ? "" : "disabled"}>Start Break</button>
            <button type="button" id="endBreakBtn" class="btn-ghost" ${canEndBreak ? "" : "disabled"}>End Break</button>
          </div>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;">
          <button type="button" class="btn-ghost btn-sm" data-quick-break="bio_break" ${canStartBreak ? "" : "disabled"}>+ Bio Break</button>
          <button type="button" class="btn-ghost btn-sm" data-quick-break="meeting_break" ${canStartBreak ? "" : "disabled"}>+ Meeting Break</button>
          <button type="button" class="btn-ghost btn-sm" data-quick-break="tea_break" ${canStartBreak ? "" : "disabled"}>+ Tea Break</button>
        </div>

        <div class="mt-12">
          ${buildDonutChartHtml({
            netMinutes: timing.netMinutes,
            bioMinutes,
            meetingMinutes,
            teaMinutes,
            periodLabel
          })}
        </div>
      </section>

      <section class="glass-card p-24 mt-20">
        <h3>Monthly Member Summary (${escapeHtml(periodLabel)})</h3>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Days</th>
                <th>WFH</th>
                <th>Late</th>
                <th>Under 9h</th>
                <th>Total Net</th>
                <th>Overtime</th>
                <th>Breaks (B / M / T)</th>
              </tr>
            </thead>
            <tbody>
              ${
                monthlySummary.length === 0
                  ? `<tr><td colspan="8" class="muted-text">No summary data for this period.</td></tr>`
                  : monthlySummary
                      .map(
                        (row) => `
                          <tr>
                            <td>${escapeHtml(row.name)}</td>
                            <td>${row.days}</td>
                            <td>${row.wfhDays}</td>
                            <td>${row.late}</td>
                            <td>${row.under9h > 0 ? `<span class="badge" style="background:#fee2e2;color:#991b1b;">${row.under9h}</span>` : `0`}</td>
                            <td><strong>${escapeHtml(formatDurationHm(row.netMinutes))}</strong></td>
                            <td>${escapeHtml(formatDurationHm(row.overtimeMinutes))}</td>
                            <td>${row.bio + row.meeting + row.tea}m <span class="muted-text">(${row.bio} / ${row.meeting} / ${row.tea})</span></td>
                          </tr>
                        `
                      )
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </section>

      <section class="glass-card p-24 mt-20">
        <h3>Break Logs</h3>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                <th>Date</th>
                ${isStaff ? "<th>Member</th>" : ""}
                <th>Break Type</th>
                <th>Start</th>
                <th>End</th>
                <th>Duration</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${
                breaks.length === 0
                  ? `<tr><td colspan="${isStaff ? 7 : 6}" class="muted-text">No breaks logged for this period.</td></tr>`
                  : breaks
                      .map(
                        (b) => `
                          <tr>
                            <td>${escapeHtml(b.dateKey || "-")}</td>
                            ${isStaff ? `<td>${escapeHtml(nameMap.get(b.userId) || b.userId)}</td>` : ""}
                            <td>${escapeHtml(BREAK_LABELS[b.breakType] || b.breakType || "-")}</td>
                            <td>${escapeHtml(formatTimeSafe(b.startAt))}</td>
                            <td>${escapeHtml(formatTimeSafe(b.endAt))}</td>
                            <td>${b.status === "active" && isShiftRunning ? `${activeBreakElapsedMins} min (live)` : `${Number(b.durationMinutes || 0)} min`}</td>
                            <td>${b.status === "active" && isShiftRunning ? `<span class="badge status-pending">Active</span>` : `<span class="badge status-active">Completed</span>`}</td>
                          </tr>
                        `
                      )
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </section>

      <section class="glass-card p-24 mt-20">
        <h3>Attendance Records</h3>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Member</th>
                <th>Mode</th>
                <th>Check In</th>
                <th>Check Out</th>
                <th>Worked</th>
                <th>Breaks</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${
                records.length === 0
                  ? `<tr><td colspan="8" class="muted-text">No records for this period.</td></tr>`
                  : records
                      .map((r) => {
                        const m = getRecordMetrics(r, allBreaks, nowMs);
                        const statusBadge = m.isUnder9h
                          ? `<span class="badge" style="background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;">Under 9h</span>`
                          : r.isLate
                            ? `<span class="badge status-pending">Late</span>`
                            : `<span class="badge status-active">On Time</span>`;
                        return `
                          <tr>
                            <td>${escapeHtml(r.dateKey || "-")}</td>
                            <td>${escapeHtml(nameMap.get(r.userId) || r.userId)}</td>
                            <td>${escapeHtml(r.workMode || "Office")}</td>
                            <td>${escapeHtml(formatTimeSafe(r.checkInAt))}</td>
                            <td>${escapeHtml(formatTimeSafe(r.checkOutAt))}</td>
                            <td>${escapeHtml(formatDurationHm(m.netMinutes))}</td>
                            <td>${m.breakdown.total}m <span class="muted-text">(B:${m.breakdown.bio} M:${m.breakdown.meeting} T:${m.breakdown.tea})</span></td>
                            <td>${statusBadge}</td>
                          </tr>
                        `;
                      })
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </section>

      <section class="glass-card p-24 mt-20">
        <h3>Request Attendance Correction</h3>
        <form id="correctionForm" class="inline-form mt-12">
          <input name="dateKey" type="date" class="input-field" value="${todayKey}" required />
          <input name="reason" class="input-field" placeholder="Reason (missed check-out, under 9h note, travel)" required />
          <button type="submit" class="btn-primary">Submit Request</button>
        </form>
        <div id="correctionFeedback" class="mt-12 muted-text"></div>

        <div class="table-wrap mt-16">
          <table class="data-table">
            <thead>
              <tr>
                <th>Date</th>
                ${isStaff ? "<th>Member</th>" : ""}
                <th>Reason</th>
                <th>Status</th>
                ${isStaff ? "<th>Action</th>" : ""}
              </tr>
            </thead>
            <tbody>
              ${corrections
                .map(
                  (c) => `
                    <tr data-corr-id="${escapeHtml(c.id)}">
                      <td>${escapeHtml(c.dateKey || "-")}</td>
                      ${isStaff ? `<td>${escapeHtml(nameMap.get(c.userId) || c.userId)}</td>` : ""}
                      <td>${escapeHtml(c.reason || "-")}</td>
                      <td>${escapeHtml(c.status || "pending")}</td>
                      ${
                        isStaff
                          ? `
                            <td class="action-cell">
                              <button type="button" class="btn-ghost btn-sm" data-corr-action="approved">Approve</button>
                              <button type="button" class="btn-ghost btn-sm" data-corr-action="rejected">Reject</button>
                            </td>
                          `
                          : ""
                      }
                    </tr>
                  `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </section>
    `;

    const updateLiveClock = () => {
      const tickNow = Date.now();
      const clockEl = document.getElementById("liveShiftClock");
      if (clockEl) {
        if (activeBreak) {
          clockEl.textContent = formatElapsedHms(activeBreakStartMs, tickNow);
        } else if (isShiftRunning) {
          clockEl.textContent = formatElapsedHms(checkInMs, tickNow);
        } else if (hasCheckedOut) {
          clockEl.textContent = formatElapsedHms(checkInMs, checkOutMs);
        } else {
          clockEl.textContent = "00:00:00";
        }
      }
      if (todayRecord && isShiftRunning) {
        const m = getRecordMetrics(todayRecord, allBreaks, tickNow);
        const netEl = document.getElementById("liveNetHours");
        const metaEl = document.getElementById("live9hMeta");
        if (netEl) netEl.textContent = formatDurationHm(m.netMinutes);
        if (metaEl) {
          const pct = Math.min(100, Math.round((m.netMinutes / SHIFT_TARGET_MINUTES) * 100));
          metaEl.textContent = `${pct}% of 9h target · ${formatDurationHm(m.shortfallMinutes)} left`;
        }
      }
    };

    updateLiveClock();
    if (isShiftRunning) {
      liveTimerId = setInterval(updateLiveClock, 1000);
    }

    document.getElementById("attWorkModeSelect")?.addEventListener("change", (e) => {
      workMode = e.target.value === "WFH" ? "WFH" : "Office";
    });

    document.getElementById("attMonthFilter")?.addEventListener("change", (e) => {
      selectedMonth = e.target.value || getCurrentMonthKey();
      loadAttendance();
    }, { once: true });

    document.getElementById("attAllMonthsBtn")?.addEventListener("click", () => {
      showAllMonths = !showAllMonths;
      loadAttendance();
    }, { once: true });

    document.getElementById("attExportCsvBtn")?.addEventListener("click", async () => {
      try {
        const headers = [
          "Member Name",
          "Date",
          "Work Mode",
          "Check In",
          "Check Out",
          "Gross Hours",
          "Bio Break (min)",
          "Meeting Break (min)",
          "Tea Break (min)",
          "Total Break (min)",
          "Net Worked Hours",
          "9h Target Status",
          "Overtime Hours",
          "Late Status"
        ];

        const rows = records.map((r) => {
          const m = getRecordMetrics(r, allBreaks, Date.now());
          return [
            nameMap.get(r.userId) || r.userId,
            r.dateKey || "-",
            r.workMode || "Office",
            formatTimeSafe(r.checkInAt),
            formatTimeSafe(r.checkOutAt),
            formatDurationHm(m.grossMinutes),
            m.breakdown.bio,
            m.breakdown.meeting,
            m.breakdown.tea,
            m.breakdown.total,
            formatDurationHm(m.netMinutes),
            m.isCompleted ? (m.isUnder9h ? `Under 9h (Short ${formatDurationHm(m.shortfallMinutes)})` : "9h Met") : "In Progress",
            formatDurationHm(m.overtimeMinutes),
            r.isLate ? "Late" : "On Time"
          ];
        });

        const csvContent = [headers, ...rows]
          .map((row) => row.map(escapeCsvCell).join(","))
          .join("\n");

        const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `webnocks-attendance-report-${showAllMonths ? "all-months" : selectedMonth}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);

        await logActivity(user.uid, "attendance.report_export", "attendance", periodLabel, {
          rowsCount: rows.length
        });
        setNotice("Attendance report exported.");
      } catch (err) {
        setNotice(err?.message || "Failed to export report.", true);
      }
    });

    const startBreakByType = async (breakType) => {
      if (!canStartBreak) return;
      try {
        const key = getTodayKey();
        const ref = await addDoc(collection(db, "attendanceBreaks"), {
          userId: user.uid,
          dateKey: key,
          breakType,
          status: "active",
          startAt: new Date(),
          endAt: null,
          durationMinutes: 0,
          createdAt: serverTimestamp()
        });
        await logActivity(user.uid, "attendance.break_start", "attendanceBreak", ref.id, { dateKey: key, breakType });
        await loadAttendance();
      } catch (err) {
        setNotice(err?.message || "Could not start break.", true);
      }
    };

    const endActiveBreak = async () => {
      if (!canEndBreak || !activeBreak) return;
      try {
        const startMs = toDateSafe(activeBreak.startAt)?.getTime() || Date.now();
        const durationMinutes = Math.max(1, Math.round((Date.now() - startMs) / 60000));
        await updateDoc(doc(db, "attendanceBreaks", activeBreak.id), {
          status: "completed",
          endAt: new Date(),
          durationMinutes,
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "attendance.break_end", "attendanceBreak", activeBreak.id, {
          breakType: activeBreak.breakType,
          durationMinutes
        });
        await loadAttendance();
      } catch (err) {
        setNotice(err?.message || "Could not end break.", true);
      }
    };

    document.getElementById("startBreakBtn")?.addEventListener("click", async () => {
      const breakType = document.getElementById("breakTypeSelect")?.value || "bio_break";
      await startBreakByType(breakType);
    }, { once: true });

    container.querySelectorAll("[data-quick-break]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await startBreakByType(btn.dataset.quickBreak);
      }, { once: true });
    });

    document.getElementById("endBreakBtn")?.addEventListener("click", endActiveBreak, { once: true });
    document.getElementById("bannerEndBreakBtn")?.addEventListener("click", endActiveBreak, { once: true });

    document.getElementById("attCheckInBtn")?.addEventListener("click", async () => {
      const key = getTodayKey();
      const existing = allRecords.find((d) => d.userId === user.uid && d.dateKey === key);
      if (existing) {
        setNotice("Only one check-in is allowed per day.", true);
        return;
      }
      try {
        const now = new Date();
        const late = isLateCheckIn(now);
        const selectedMode = document.getElementById("attWorkModeSelect")?.value === "WFH" ? "WFH" : "Office";
        const ref = await addDoc(collection(db, "attendance"), {
          userId: user.uid,
          dateKey: key,
          workMode: selectedMode,
          checkInAt: now,
          checkOutAt: null,
          isLate: late,
          createdAt: serverTimestamp()
        });
        await logActivity(user.uid, "attendance.checkin", "attendance", ref.id, { dateKey: key, isLate: late, workMode: selectedMode });
        await loadAttendance();
      } catch (err) {
        setNotice(err?.message || "Check-in failed.", true);
      }
    }, { once: true });

    document.getElementById("attCheckOutBtn")?.addEventListener("click", async () => {
      const key = getTodayKey();
      const existing = allRecords.find((d) => d.userId === user.uid && d.dateKey === key);
      if (!existing) {
        setNotice("Please check in first.", true);
        return;
      }
      if (existing.checkOutAt) {
        setNotice("Today's check-out is already locked.", true);
        return;
      }
      try {
        const openBreaks = allBreaks.filter(
          (b) => b.userId === user.uid && b.dateKey === key && b.status === "active"
        );
        const now = new Date();
        for (const b of openBreaks) {
          const startMs = toDateSafe(b.startAt)?.getTime() || now.getTime();
          const durationMinutes = Math.max(1, Math.round((now.getTime() - startMs) / 60000));
          await updateDoc(doc(db, "attendanceBreaks", b.id), {
            status: "completed",
            endAt: now,
            durationMinutes,
            updatedAt: serverTimestamp()
          });
        }

        await updateDoc(doc(db, "attendance", existing.id), {
          checkOutAt: now,
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "attendance.checkout", "attendance", existing.id, { dateKey: key });
        await loadAttendance();
      } catch (err) {
        setNotice(err?.message || "Check-out failed.", true);
      }
    }, { once: true });

    document.getElementById("correctionForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const data = new FormData(e.target);
        const dateKey = String(data.get("dateKey") || "");
        const reason = String(data.get("reason") || "").trim();
        const ref = await addDoc(collection(db, "attendanceCorrections"), {
          userId: user.uid,
          dateKey,
          reason,
          status: "pending",
          createdAt: serverTimestamp()
        });
        await logActivity(user.uid, "attendance.correction_request", "attendanceCorrection", ref.id, { dateKey });
        document.getElementById("correctionFeedback").textContent = "Correction request submitted.";
        e.target.reset();
        await loadAttendance();
      } catch (err) {
        document.getElementById("correctionFeedback").textContent = err?.message || "Failed to submit correction.";
      }
    });

    container.querySelectorAll("[data-corr-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isStaff) return;
        const corrId = btn.closest("tr")?.dataset.corrId;
        const nextStatus = btn.dataset.corrAction;
        if (!corrId) return;
        try {
          await updateDoc(doc(db, "attendanceCorrections", corrId), {
            status: nextStatus,
            reviewedBy: user.uid,
            updatedAt: serverTimestamp()
          });
          await logActivity(user.uid, `attendance.correction_${nextStatus}`, "attendanceCorrection", corrId);
          await loadAttendance();
        } catch (err) {
          setNotice(err?.message || "Could not update correction.", true);
        }
      });
    });
  };

  await loadAttendance();
  return cleanup;
}
