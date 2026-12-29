// Performance KPIs, EOD reports, and VPI scoring module for Webnocks CRM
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

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function computeVpiScore({ targetScore, actualScore, attendancePct }) {
  const safeTarget = Math.max(Number(targetScore || 100), 1);
  const kpiRatio = Math.min(1.2, Number(actualScore || 0) / safeTarget);
  const attFactor = Math.min(1, Math.max(0, Number(attendancePct || 100) / 100));
  return Math.round(kpiRatio * attFactor * 100);
}

export async function render({ container, actionsEl, user, profile }) {
  const role = profile.role || "employee";
  const isStaff = role === "admin" || role === "management";
  let selectedPeriod = new Date().toISOString().slice(0, 7);

  actionsEl.innerHTML = `
    <input id="perfMonthFilter" type="month" class="input-field input-sm" value="${escapeHtml(selectedPeriod)}" />
    <button type="button" id="perfRefreshBtn" class="btn-ghost">Refresh</button>
  `;

  const loadPerformance = async () => {
    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading performance &amp; EOD logs...</p></section>`;

    const perfQuery = isStaff
      ? collection(db, "performance")
      : query(collection(db, "performance"), where("userId", "==", user.uid));

    const [perfSnap, usersSnap] = await Promise.all([
      getDocs(perfQuery),
      isStaff ? getDocs(collection(db, "users")) : Promise.resolve({ docs: [] })
    ]);

    const teamUsers = usersSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((u) => u.status === "active");
    const nameMap = new Map(teamUsers.map((u) => [u.id, u.fullName || u.email || u.id]));

    const allLogs = perfSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const filtered = allLogs
      .filter((p) => !selectedPeriod || (p.dateKey || "").startsWith(selectedPeriod))
      .sort((a, b) => (b.dateKey || "").localeCompare(a.dateKey || ""));

    const avgVpi = filtered.length
      ? Math.round(filtered.reduce((sum, p) => sum + Number(p.vpiScore || 0), 0) / filtered.length)
      : 0;
    const reviewedCount = filtered.filter((p) => p.status === "reviewed").length;

    container.innerHTML = `
      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">EOD Submissions</div>
          <div class="stat-value">${filtered.length}</div>
          <div class="stat-meta">Period: ${escapeHtml(selectedPeriod || "All")}</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Average VPI Score</div>
          <div class="stat-value">${avgVpi}%</div>
          <div class="stat-meta">KPI × Attendance weighted</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Reviewed Logs</div>
          <div class="stat-value">${reviewedCount}</div>
          <div class="stat-meta">Manager / Admin sign-off</div>
        </article>
      </section>

      <section class="glass-card p-24 mt-20">
        <h3>Submit Daily EOD &amp; KPI Report</h3>
        <form id="eodForm" class="lead-form-grid mt-12">
          <input name="dateKey" type="date" class="input-field" value="${new Date().toISOString().slice(0, 10)}" required />
          <input name="targetScore" type="number" min="1" max="1000" class="input-field" value="100" placeholder="Target KPI" required />
          <input name="actualScore" type="number" min="0" max="1000" class="input-field" value="90" placeholder="Achieved KPI" required />
          <input name="attendancePct" type="number" min="0" max="100" class="input-field" value="100" placeholder="Attendance %" required />
          <input name="completedTasks" class="input-field span-2" placeholder="Key deliverables completed today" required />
          <input name="blockers" class="input-field span-2" placeholder="Blockers / Next day plan" />
          <button type="submit" class="btn-primary">Submit EOD</button>
        </form>
        <div id="perfFeedback" class="mt-12 muted-text"></div>
      </section>

      <section class="glass-card p-24 mt-20">
        <div class="section-header">
          <h3>Performance &amp; EOD History</h3>
          <span class="muted-text small-text">${isStaff ? "Staff review queue" : "Your submitted reports"}</span>
        </div>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                <th>Date</th>
                ${isStaff ? "<th>Member</th>" : ""}
                <th>Deliverables</th>
                <th>KPI</th>
                <th>VPI</th>
                <th>Status</th>
                ${isStaff ? "<th>Review</th>" : ""}
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length === 0
                  ? `<tr><td colspan="${isStaff ? 7 : 5}" class="muted-text">No EOD reports for ${escapeHtml(selectedPeriod)}.</td></tr>`
                  : filtered.map((p) => `
                      <tr data-perf-id="${escapeHtml(p.id)}">
                        <td>${escapeHtml(p.dateKey || "-")}</td>
                        ${isStaff ? `<td>${escapeHtml(nameMap.get(p.userId) || p.userId)}</td>` : ""}
                        <td>
                          <div>${escapeHtml(p.completedTasks || "-")}</div>
                          ${p.managerNote ? `<div class="muted-text small-text">Note: ${escapeHtml(p.managerNote)}</div>` : ""}
                        </td>
                        <td>${escapeHtml(`${p.actualScore ?? 0}/${p.targetScore ?? 100}`)}</td>
                        <td><strong>${escapeHtml(`${p.vpiScore ?? 0}%`)}</strong></td>
                        <td><span class="badge status-${escapeHtml(p.status || "submitted")}">${escapeHtml(p.status || "submitted")}</span></td>
                        ${
                          isStaff
                            ? `<td><button type="button" class="btn-primary btn-sm perf-review-btn">Review</button></td>`
                            : ""
                        }
                      </tr>
                    `).join("")
              }
            </tbody>
          </table>
        </div>
      </section>
    `;

    document.getElementById("eodForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const dateKey = String(fd.get("dateKey") || "");
      const targetScore = Math.max(1, Number(fd.get("targetScore") || 100));
      const actualScore = Math.max(0, Number(fd.get("actualScore") || 0));
      const attendancePct = Math.min(100, Math.max(0, Number(fd.get("attendancePct") || 100)));
      const completedTasks = String(fd.get("completedTasks") || "").trim();
      const blockers = String(fd.get("blockers") || "").trim();
      const vpiScore = computeVpiScore({ targetScore, actualScore, attendancePct });

      const ref = await addDoc(collection(db, "performance"), {
        userId: user.uid,
        dateKey,
        targetScore,
        actualScore,
        attendancePct,
        vpiScore,
        completedTasks,
        blockers,
        status: "submitted",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      await logActivity(user.uid, "performance.eod_submit", "performance", ref.id, { dateKey, vpiScore });
      document.getElementById("perfFeedback").textContent = `EOD submitted (VPI: ${vpiScore}%).`;
      e.target.reset();
      await loadPerformance();
    });

    container.querySelectorAll(".perf-review-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isStaff) return;
        const perfId = btn.closest("tr")?.dataset.perfId;
        if (!perfId) return;
        const managerNote = (window.prompt("Manager feedback / review note:") || "").trim();
        await updateDoc(doc(db, "performance", perfId), {
          status: "reviewed",
          managerNote,
          reviewedBy: user.uid,
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "performance.review", "performance", perfId);
        await loadPerformance();
      });
    });
  };

  document.getElementById("perfMonthFilter")?.addEventListener("change", (e) => {
    selectedPeriod = e.target.value;
    loadPerformance();
  }, { once: true });

  document.getElementById("perfRefreshBtn")?.addEventListener("click", loadPerformance, { once: true });

  await loadPerformance();
}
