// Attendance tracking, late marks, correction requests, and reports module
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

    const [recSnap, corrSnap, usersSnap] = await Promise.all([
      getDocs(recordsQuery),
      getDocs(correctionsQuery),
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

    const lateCount = records.filter((r) => r.isLate).length;
    const presentCount = records.length;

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
          <div class="stat-label">Correction Requests</div>
          <div class="stat-value">${corrections.length}</div>
          <div class="stat-meta">Pending / Reviewed</div>
        </article>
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
