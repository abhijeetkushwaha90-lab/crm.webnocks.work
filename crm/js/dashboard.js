// Role-aware Dashboard module for Webnocks CRM
import { db } from "./firebase-config.js";
import {
  collection,
  getDocs,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

function toDateSafe(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

async function safeCount(q) {
  try {
    const snap = await getDocs(q);
    return snap.docs;
  } catch (err) {
    console.warn("Dashboard query skipped:", err?.code || err);
    return [];
  }
}

export async function render({ container, actionsEl, user, profile, navigateTo }) {
  const role = profile.role || "employee";
  const isStaff = role === "admin" || role === "management";

  actionsEl.innerHTML = `
    <button type="button" id="dashRefreshBtn" class="btn-ghost">Refresh</button>
    <button type="button" id="dashNewLeadBtn" class="btn-primary">+ New Lead</button>
  `;

  document.getElementById("dashNewLeadBtn")?.addEventListener("click", () => navigateTo("leads"));

  const loadAndRender = async () => {
    container.innerHTML = `
      <section class="glass-card p-24">
        <p class="muted-text">Loading dashboard metrics...</p>
      </section>
    `;

    const leadsQuery = isStaff
      ? collection(db, "leads")
      : query(collection(db, "leads"), where("assignedTo", "==", user.uid));

    const attendanceQuery = isStaff
      ? collection(db, "attendance")
      : query(collection(db, "attendance"), where("userId", "==", user.uid));

    const leavesQuery = isStaff
      ? query(collection(db, "leaves"), where("status", "==", "pending"))
      : query(collection(db, "leaves"), where("userId", "==", user.uid));

    const projectsQuery = isStaff
      ? collection(db, "projects")
      : query(collection(db, "projects"), where("teamUids", "array-contains", user.uid));

    const [leadsDocs, attendanceDocs, leavesDocs, projectsDocs] = await Promise.all([
      safeCount(leadsQuery),
      safeCount(attendanceQuery),
      safeCount(leavesQuery),
      safeCount(projectsQuery)
    ]);

    const now = new Date();
    let wonCount = 0;
    let lostCount = 0;
    const overdueFollowUps = [];

    leadsDocs.forEach((docSnap) => {
      const data = docSnap.data();
      const status = (data.status || "").toLowerCase();
      if (status === "won") wonCount += 1;
      if (status === "lost") lostCount += 1;

      const followUpDate = toDateSafe(data.nextFollowUp);
      if (followUpDate && followUpDate < now && status !== "won" && status !== "lost") {
        overdueFollowUps.push({
          id: docSnap.id,
          name: data.name || "Unnamed Lead",
          company: data.company || "-",
          followUpDate
        });
      }
    });

    const todayKey = now.toISOString().slice(0, 10);
    const todayAttendance = attendanceDocs.filter((d) => d.data().dateKey === todayKey).length;
    const activeProjects = projectsDocs.filter((d) => (d.data().status || "active") !== "completed").length;

    container.innerHTML = `
      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">${isStaff ? "Total Leads" : "Assigned Leads"}</div>
          <div class="stat-value">${leadsDocs.length}</div>
          <div class="stat-meta">Won: ${wonCount} • Lost: ${lostCount}</div>
        </article>

        <article class="glass-card stat-card">
          <div class="stat-label">Overdue Follow-Ups</div>
          <div class="stat-value ${overdueFollowUps.length > 0 ? "text-danger" : ""}">${overdueFollowUps.length}</div>
          <div class="stat-meta">Needs immediate action</div>
        </article>

        <article class="glass-card stat-card">
          <div class="stat-label">Attendance Today</div>
          <div class="stat-value">${todayAttendance}</div>
          <div class="stat-meta">${isStaff ? "Checked-in records" : "Your check-in status"}</div>
        </article>

        <article class="glass-card stat-card">
          <div class="stat-label">${isStaff ? "Pending Leaves" : "My Leave Requests"}</div>
          <div class="stat-value">${leavesDocs.length}</div>
          <div class="stat-meta">Active Projects: ${activeProjects}</div>
        </article>
      </section>

      <section class="glass-card p-24 mt-20">
        <div class="section-header">
          <h3>Overdue Follow-Ups</h3>
          <button type="button" id="viewAllLeadsBtn" class="btn-ghost">Open Pipeline</button>
        </div>
        ${
          overdueFollowUps.length === 0
            ? `<p class="muted-text">No overdue follow-ups right now.</p>`
            : `
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Lead</th>
                      <th>Company</th>
                      <th>Due Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${overdueFollowUps
                      .slice(0, 8)
                      .map(
                        (item) => `
                          <tr class="row-overdue">
                            <td>${item.name}</td>
                            <td>${item.company}</td>
                            <td>${item.followUpDate.toLocaleDateString("en-US")}</td>
                          </tr>
                        `
                      )
                      .join("")}
                  </tbody>
                </table>
              </div>
            `
        }
      </section>
    `;

    document.getElementById("viewAllLeadsBtn")?.addEventListener("click", () => navigateTo("leads"));
  };

  document.getElementById("dashRefreshBtn")?.addEventListener("click", loadAndRender);
  await loadAndRender();
}
