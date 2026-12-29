// Attendance tracking, break markers (Bio/Meeting/Tea), graph, corrections, and logs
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

const BREAK_LABELS = {
  bio_break: "Bio Break",
  meeting_break: "Meeting Break",
  tea_break: "Tea Break"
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

function formatTimeSafe(value) {
  if (!value) return "-";
  const dt = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  return Number.isNaN(dt.getTime())
    ? "-"
    : dt.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}

function toMillisSafe(value) {
  if (!value) return null;
  const dt = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  const ms = dt.getTime();
  return Number.isNaN(ms) ? null : ms;
}

function buildAttendanceBreakChartHtml(records, breaks, selectedMonth) {
  const map = new Map();

  for (const r of records) {
    const key = r.dateKey || "Unknown";
    if (!map.has(key)) map.set(key, { checkIns: 0, bio: 0, meeting: 0, tea: 0 });
    map.get(key).checkIns += 1;
  }

  for (const b of breaks) {
    const key = b.dateKey || "Unknown";
    if (!map.has(key)) map.set(key, { checkIns: 0, bio: 0, meeting: 0, tea: 0 });
    const mins = Number(b.durationMinutes || 0);
    if (b.breakType === "bio_break") map.get(key).bio += mins;
    else if (b.breakType === "meeting_break") map.get(key).meeting += mins;
    else if (b.breakType === "tea_break") map.get(key).tea += mins;
  }

  const days = Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-7);

  if (days.length === 0) {
    return `<div class="muted-text mt-12">No attendance or break data for ${escapeHtml(selectedMonth)} yet. Check in or start a break to see the graph.</div>`;
  }

  const maxVal = Math.max(
    1,
    ...days.map(([, v]) => Math.max(v.checkIns * 15, v.bio + v.meeting + v.tea))
  );

  const barsHtml = days
    .map(([dateKey, v]) => {
      const attHeight = Math.round(((v.checkIns * 15) / maxVal) * 100);
      const bioHeight = Math.round((v.bio / maxVal) * 100);
      const meetHeight = Math.round((v.meeting / maxVal) * 100);
      const teaHeight = Math.round((v.tea / maxVal) * 100);
      const totalBreak = v.bio + v.meeting + v.tea;

      return `
        <div style="flex:1;min-width:68px;display:flex;flex-direction:column;align-items:center;gap:6px;">
          <div style="font-size:11px;color:#64748b;">${totalBreak}m brk</div>
          <div style="width:100%;height:140px;display:flex;align-items:flex-end;justify-content:center;gap:4px;padding:6px;background:#f8fafc;border-radius:10px;border:1px solid #e2e8f0;">
            <div title="Check-Ins: ${v.checkIns}" style="width:10px;height:${Math.max(attHeight, 8)}%;background:#10b981;border-radius:4px 4px 0 0;"></div>
            <div title="Bio Break: ${v.bio} min" style="width:10px;height:${Math.max(bioHeight, v.bio ? 8 : 0)}%;background:#3b82f6;border-radius:4px 4px 0 0;"></div>
            <div title="Meeting Break: ${v.meeting} min" style="width:10px;height:${Math.max(meetHeight, v.meeting ? 8 : 0)}%;background:#8b5cf6;border-radius:4px 4px 0 0;"></div>
            <div title="Tea Break: ${v.tea} min" style="width:10px;height:${Math.max(teaHeight, v.tea ? 8 : 0)}%;background:#f59e0b;border-radius:4px 4px 0 0;"></div>
          </div>
          <div style="font-size:11px;font-weight:600;color:#334155;">${escapeHtml(dateKey.slice(5))}</div>
        </div>
      `;
    })
    .join("");

  return `
    <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:12px;margin-top:8px;">
      <span><strong style="color:#10b981;">■</strong> Check-In (scale)</span>
      <span><strong style="color:#3b82f6;">■</strong> Bio Break (min)</span>
      <span><strong style="color:#8b5cf6;">■</strong> Meeting Break (min)</span>
      <span><strong style="color:#f59e0b;">■</strong> Tea Break (min)</span>
    </div>
    <div style="display:flex;gap:12px;align-items:flex-end;overflow-x:auto;margin-top:14px;padding-bottom:4px;">
      ${barsHtml}
    </div>
  `;
}

export async function render({ container, actionsEl, user, profile }) {
  const role = profile.role || "employee";
  const isStaff = role === "admin" || role === "management";
  let selectedMonth = new Date().toISOString().slice(0, 7);

  actionsEl.innerHTML = `
    <input id="attMonthFilter" type="month" class="input-field input-sm" value="${escapeHtml(selectedMonth)}" />
    <button type="button" id="attCheckInBtn" class="btn-primary">Check In</button>
    <button type="button" id="attCheckOutBtn" class="btn-ghost">Check Out</button>
  `;

  const loadAttendance = async () => {
    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading attendance logs...</p></section>`;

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
      .sort((a, b) => (toMillisSafe(b.startAt) || 0) - (toMillisSafe(a.startAt) || 0));

    const activeBreak = breaks.find((b) => b.userId === user.uid && b.status === "active") || null;

    const lateCount = records.filter((r) => r.isLate).length;
    const presentCount = records.length;
    const totalBreakMinutes = breaks.reduce((sum, b) => sum + Number(b.durationMinutes || 0), 0);

    container.innerHTML = `
      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">Logged Days (${escapeHtml(selectedMonth)})</div>
          <div class="stat-value">${presentCount}</div>
          <div class="stat-meta">${isStaff ? "All team entries" : "Your attendance days"}</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Late Marks</div>
          <div class="stat-value ${lateCount > 0 ? "text-warning" : ""}">${lateCount}</div>
          <div class="stat-meta">After 10:15 AM</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Break Time (${escapeHtml(selectedMonth)})</div>
          <div class="stat-value">${totalBreakMinutes}m</div>
          <div class="stat-meta">${activeBreak ? `Active: ${escapeHtml(BREAK_LABELS[activeBreak.breakType] || activeBreak.breakType)}` : `${breaks.length} break logs`}</div>
        </article>
      </section>

      <section class="glass-card p-24 mt-20">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <div>
            <h3>Attendance & Break Graph</h3>
            <p class="muted-text" style="margin-top:4px;">Daily check-ins with Bio, Meeting, and Tea break minutes</p>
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
        ${buildAttendanceBreakChartHtml(records, breaks, selectedMonth)}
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

    document.getElementById("attMonthFilter")?.addEventListener("change", (e) => {
      selectedMonth = e.target.value || new Date().toISOString().slice(0, 7);
      loadAttendance();
    }, { once: true });

    document.getElementById("startBreakBtn")?.addEventListener("click", async () => {
      if (activeBreak) return;
      const breakType = document.getElementById("breakTypeSelect")?.value || "bio_break";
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
    }, { once: true });

    document.getElementById("endBreakBtn")?.addEventListener("click", async () => {
      if (!activeBreak) return;
      const startMs = toMillisSafe(activeBreak.startAt) || Date.now();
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
