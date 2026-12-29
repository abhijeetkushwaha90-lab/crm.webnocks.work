// MNC Attendance Suite: Donut Graph, Live Shift Timing, Break Markers, Corrections & Logs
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
const SHIFT_TARGET_MINUTES = 8 * 60; // 8 hours MNC target
const DAILY_BREAK_QUOTA_MINUTES = 45;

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

function getTodayKey() {
  return new Date().toISOString().slice(0, 10);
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

function calculateWorkedMinutes(records, breaks, nowMs = Date.now()) {
  let grossMinutes = 0;
  for (const r of records) {
    const start = toDateSafe(r.checkInAt);
    if (!start) continue;
    const end = toDateSafe(r.checkOutAt) || new Date(nowMs);
    const diff = Math.max(0, (end.getTime() - start.getTime()) / 60000);
    grossMinutes += Math.min(diff, 14 * 60);
  }

  let breakMinutes = 0;
  for (const b of breaks) {
    if (b.status === "active") {
      const start = toDateSafe(b.startAt);
      if (start) {
        breakMinutes += Math.max(0, (nowMs - start.getTime()) / 60000);
      }
    } else {
      breakMinutes += Number(b.durationMinutes || 0);
    }
  }

  const netMinutes = Math.max(0, grossMinutes - breakMinutes);
  const overtimeMinutes = Math.max(0, netMinutes - SHIFT_TARGET_MINUTES);
  return { grossMinutes, breakMinutes, netMinutes, overtimeMinutes };
}

function buildDonutChartHtml({ netMinutes, bioMinutes, meetingMinutes, teaMinutes, selectedMonth }) {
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
          <text x="78" y="96" text-anchor="middle" font-size="11" fill="#64748b">${escapeHtml(selectedMonth)}</text>
        </svg>
        <div class="muted-text">Check in or log a break to populate the MNC donut breakdown.</div>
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
        <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;padding:6px 10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;min-width:190px;">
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
  const role = profile.role || "employee";
  const isStaff = role === "admin" || role === "management";
  let selectedMonth = new Date().toISOString().slice(0, 7);
  let liveTimerId = null;

  actionsEl.innerHTML = `
    <input id="attMonthFilter" type="month" class="input-field input-sm" value="${escapeHtml(selectedMonth)}" />
    <button type="button" id="attCheckInBtn" class="btn-primary">Check In</button>
    <button type="button" id="attCheckOutBtn" class="btn-ghost">Check Out</button>
  `;

  const loadAttendance = async () => {
    if (liveTimerId) {
      clearInterval(liveTimerId);
      liveTimerId = null;
    }

    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading MNC attendance suite...</p></section>`;

    const recordsQuery = isStaff
      ? collection(db, "attendance")
      : query(collection(db, "attendance"), where("userId", "==", user.uid));

    const correctionsQuery = isStaff
      ? collection(db, "attendanceCorrections")
      : query(collection(db, "attendanceCorrections"), where("userId", "==", user.uid));

    const breaksQuery = isStaff
      ? collection(db, "attendanceBreaks")
      : query(collection(db, "attendanceBreaks"), where("userId", "==", user.uid));

    const [recSnap, corrSnap, breakSnap, usersSnap] = await Promise.all([
      getDocs(recordsQuery),
      getDocs(correctionsQuery),
      getDocs(breaksQuery),
      isStaff ? getDocs(collection(db, "users")) : Promise.resolve({ docs: [] })
    ]);

    const nameMap = new Map(
      usersSnap.docs.map((d) => [d.id, d.data().fullName || d.data().email || d.id])
    );

    const records = recSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((r) => (r.dateKey || "").startsWith(selectedMonth))
      .sort((a, b) => (b.dateKey || "").localeCompare(a.dateKey || ""));

    const corrections = corrSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.dateKey || "").localeCompare(a.dateKey || ""));

    const breaks = breakSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((b) => (b.dateKey || "").startsWith(selectedMonth))
      .sort((a, b) => (toDateSafe(b.startAt)?.getTime() || 0) - (toDateSafe(a.startAt)?.getTime() || 0));

    const activeBreak = breaks.find((b) => b.userId === user.uid && b.status === "active") || null;

    const bioMinutes = breaks
      .filter((b) => b.breakType === "bio_break")
      .reduce((s, b) => s + Number(b.durationMinutes || 0), 0);
    const meetingMinutes = breaks
      .filter((b) => b.breakType === "meeting_break")
      .reduce((s, b) => s + Number(b.durationMinutes || 0), 0);
    const teaMinutes = breaks
      .filter((b) => b.breakType === "tea_break")
      .reduce((s, b) => s + Number(b.durationMinutes || 0), 0);

    const timing = calculateWorkedMinutes(records, breaks);
    const lateCount = records.filter((r) => r.isLate).length;
    const quotaPct = Math.min(100, Math.round((timing.breakMinutes / DAILY_BREAK_QUOTA_MINUTES) * 100));

    const todayRecord = records.find((r) => r.userId === user.uid && r.dateKey === getTodayKey());
    const shiftStateLabel = activeBreak
      ? `On ${BREAK_LABELS[activeBreak.breakType] || "Break"}`
      : todayRecord && !todayRecord.checkOutAt
        ? "Shift Active"
        : todayRecord?.checkOutAt
          ? "Shift Completed"
          : "Not Checked In";

    container.innerHTML = `
      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">Net Working Hours</div>
          <div class="stat-value" id="liveNetHours">${escapeHtml(formatDurationHm(timing.netMinutes))}</div>
          <div class="stat-meta">Shift: 09:30 AM – 06:30 PM · ${escapeHtml(shiftStateLabel)}</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Overtime & Late Marks</div>
          <div class="stat-value ${lateCount > 0 ? "text-warning" : ""}">${escapeHtml(formatDurationHm(timing.overtimeMinutes))}</div>
          <div class="stat-meta">${lateCount} late check-ins (after 10:15 AM)</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Break Utilization</div>
          <div class="stat-value">${escapeHtml(formatDurationHm(timing.breakMinutes))}</div>
          <div class="stat-meta">${quotaPct}% of ${DAILY_BREAK_QUOTA_MINUTES}m reference quota · ${breaks.length} logs</div>
        </article>
      </section>

      <section class="glass-card p-24 mt-20">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <div>
            <h3>MNC Attendance & Break Donut</h3>
            <p class="muted-text" style="margin-top:4px;">Live shift timing, Bio / Meeting / Tea break distribution</p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <select id="breakTypeSelect" class="input-field input-sm" ${activeBreak ? "disabled" : ""}>
              <option value="bio_break">Bio Break</option>
              <option value="meeting_break">Meeting Break</option>
              <option value="tea_break">Tea Break</option>
            </select>
            <button type="button" id="startBreakBtn" class="btn-primary" ${activeBreak ? "disabled" : ""}>Start Break</button>
            <button type="button" id="endBreakBtn" class="btn-ghost" ${activeBreak ? "" : "disabled"}>End Break</button>
          </div>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;">
          <button type="button" class="btn-ghost btn-sm" data-quick-break="bio_break" ${activeBreak ? "disabled" : ""}>+ Bio Break</button>
          <button type="button" class="btn-ghost btn-sm" data-quick-break="meeting_break" ${activeBreak ? "disabled" : ""}>+ Meeting Break</button>
          <button type="button" class="btn-ghost btn-sm" data-quick-break="tea_break" ${activeBreak ? "disabled" : ""}>+ Tea Break</button>
        </div>

        <div class="mt-12">
          ${buildDonutChartHtml({
            netMinutes: timing.netMinutes,
            bioMinutes,
            meetingMinutes,
            teaMinutes,
            selectedMonth
          })}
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
                  ? `<tr><td colspan="${isStaff ? 7 : 6}" class="muted-text">No breaks logged for this month.</td></tr>`
                  : breaks
                      .map(
                        (b) => `
                          <tr>
                            <td>${escapeHtml(b.dateKey || "-")}</td>
                            ${isStaff ? `<td>${escapeHtml(nameMap.get(b.userId) || b.userId)}</td>` : ""}
                            <td>${escapeHtml(BREAK_LABELS[b.breakType] || b.breakType || "-")}</td>
                            <td>${escapeHtml(formatTimeSafe(b.startAt))}</td>
                            <td>${escapeHtml(formatTimeSafe(b.endAt))}</td>
                            <td>${Number(b.durationMinutes || 0)} min</td>
                            <td>${b.status === "active" ? `<span class="badge status-pending">Active</span>` : `<span class="badge status-active">Completed</span>`}</td>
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
                ${isStaff ? "<th>Member</th>" : ""}
                <th>Check In</th>
                <th>Check Out</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${
                records.length === 0
                  ? `<tr><td colspan="${isStaff ? 5 : 4}" class="muted-text">No records for this month.</td></tr>`
                  : records
                      .map(
                        (r) => `
                          <tr>
                            <td>${escapeHtml(r.dateKey || "-")}</td>
                            ${isStaff ? `<td>${escapeHtml(nameMap.get(r.userId) || r.userId)}</td>` : ""}
                            <td>${escapeHtml(formatTimeSafe(r.checkInAt))}</td>
                            <td>${escapeHtml(formatTimeSafe(r.checkOutAt))}</td>
                            <td>${r.isLate ? `<span class="badge status-pending">Late</span>` : `<span class="badge status-active">On Time</span>`}</td>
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
        <h3>Request Attendance Correction</h3>
        <form id="correctionForm" class="inline-form mt-12">
          <input name="dateKey" type="date" class="input-field" value="${getTodayKey()}" required />
          <input name="reason" class="input-field" placeholder="Reason (missed check-out, travel, etc.)" required />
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

    // Live timer update every 60s when shift is active
    liveTimerId = setInterval(() => {
      const el = document.getElementById("liveNetHours");
      if (!el) return;
      const updated = calculateWorkedMinutes(records, breaks, Date.now());
      el.textContent = formatDurationHm(updated.netMinutes);
    }, 60000);

    const startBreakByType = async (breakType) => {
      if (activeBreak) return;
      const todayKey = getTodayKey();
      const ref = await addDoc(collection(db, "attendanceBreaks"), {
        userId: user.uid,
        dateKey: todayKey,
        breakType,
        status: "active",
        startAt: new Date(),
        endAt: null,
        durationMinutes: 0,
        createdAt: serverTimestamp()
      });
      await logActivity(user.uid, "attendance.break_start", "attendanceBreak", ref.id, { dateKey: todayKey, breakType });
      await loadAttendance();
    };

    document.getElementById("attMonthFilter")?.addEventListener("change", (e) => {
      selectedMonth = e.target.value || new Date().toISOString().slice(0, 7);
      loadAttendance();
    }, { once: true });

    document.getElementById("startBreakBtn")?.addEventListener("click", async () => {
      const breakType = document.getElementById("breakTypeSelect")?.value || "bio_break";
      await startBreakByType(breakType);
    }, { once: true });

    container.querySelectorAll("[data-quick-break]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await startBreakByType(btn.dataset.quickBreak);
      }, { once: true });
    });

    document.getElementById("endBreakBtn")?.addEventListener("click", async () => {
      if (!activeBreak) return;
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
    }, { once: true });

    document.getElementById("attCheckInBtn")?.addEventListener("click", async () => {
      const todayKey = getTodayKey();
      const existing = recSnap.docs.find(
        (d) => d.data().userId === user.uid && d.data().dateKey === todayKey
      );
      if (existing) {
        alert("You have already checked in today.");
        return;
      }
      const now = new Date();
      const late = isLateCheckIn(now);
      const ref = await addDoc(collection(db, "attendance"), {
        userId: user.uid,
        dateKey: todayKey,
        checkInAt: now,
        checkOutAt: null,
        isLate: late,
        createdAt: serverTimestamp()
      });
      await logActivity(user.uid, "attendance.checkin", "attendance", ref.id, { dateKey: todayKey, isLate: late });
      await loadAttendance();
    }, { once: true });

    document.getElementById("attCheckOutBtn")?.addEventListener("click", async () => {
      const todayKey = getTodayKey();
      const existing = recSnap.docs.find(
        (d) => d.data().userId === user.uid && d.data().dateKey === todayKey
      );
      if (!existing) {
        alert("Please check in first.");
        return;
      }
      await updateDoc(doc(db, "attendance", existing.id), {
        checkOutAt: new Date(),
        updatedAt: serverTimestamp()
      });
      await logActivity(user.uid, "attendance.checkout", "attendance", existing.id, { dateKey: todayKey });
      await loadAttendance();
    }, { once: true });

    document.getElementById("correctionForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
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
    });

    container.querySelectorAll("[data-corr-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isStaff) return;
        const corrId = btn.closest("tr")?.dataset.corrId;
        const nextStatus = btn.dataset.corrAction;
        if (!corrId) return;
        await updateDoc(doc(db, "attendanceCorrections", corrId), {
          status: nextStatus,
          reviewedBy: user.uid,
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, `attendance.correction_${nextStatus}`, "attendanceCorrection", corrId);
        await loadAttendance();
      });
    });
  };

  await loadAttendance();
}
