// Role-aware Dashboard module for Webnocks CRM (with Login Details, Session Meta & Team Status)
import { db } from "./firebase-config.js";
import {
  collection,
  getDocs,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toDateSafe(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatDateTimeSafe(value) {
  const dt = toDateSafe(value);
  if (!dt) return "-";
  return dt.toLocaleString("en-US", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function getLocalDateKey(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function detectBrowserName(userAgent = "") {
  const ua = String(userAgent || "");
  if (!ua) return "Unknown";
  if (ua.includes("Edg/")) return "Edge";
  if (ua.includes("OPR/") || ua.includes("Opera")) return "Opera";
  if (ua.includes("Chrome/")) return "Chrome";
  if (ua.includes("Firefox/")) return "Firefox";
  if (ua.includes("Safari/") && !ua.includes("Chrome/")) return "Safari";
  return "Browser";
}

async function safeDocs(q) {
  try {
    const snap = await getDocs(q);
    return snap.docs;
  } catch (err) {
    console.warn("Dashboard query skipped:", err?.code || err);
    return [];
  }
}

export async function render({ container, actionsEl, user, profile, navigateTo }) {
  const role = String(profile?.role || "employee").toLowerCase();
  const isStaff = role === "admin" || role === "management";

  actionsEl.innerHTML = `
    <button type="button" id="dashRefreshBtn" class="btn-ghost" style="white-space:nowrap;">Refresh</button>
    <button type="button" id="dashNewLeadBtn" class="btn-primary" style="white-space:nowrap;">+ New Lead</button>
  `;

  const loadAndRender = async () => {
    container.innerHTML = `
      <section class="glass-card p-24">
        <p class="muted-text">Loading Webnocks dashboard metrics...</p>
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

    const usersQuery = isStaff
      ? collection(db, "users")
      : query(collection(db, "users"), where("uid", "==", user.uid));

    const logsQuery = isStaff
      ? collection(db, "activityLogs")
      : query(collection(db, "activityLogs"), where("actorUid", "==", user.uid));

    const [leadsDocs, attendanceDocs, leavesDocs, projectsDocs, usersDocs, logsDocs] = await Promise.all([
      safeDocs(leadsQuery),
      safeDocs(attendanceQuery),
      safeDocs(leavesQuery),
      safeDocs(projectsQuery),
      safeDocs(usersQuery),
      safeDocs(logsQuery)
    ]);

    const now = new Date();
    let wonCount = 0;
    let lostCount = 0;
    const overdueFollowUps = [];

    leadsDocs.forEach((docSnap) => {
      const data = docSnap.data();
      const status = String(data.status || "").toLowerCase();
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

    const todayKey = getLocalDateKey(now);
    const todayRecords = attendanceDocs.filter((d) => d.data().dateKey === todayKey);
    const todayAttendance = todayRecords.length;
    const myTodayRecord = todayRecords.find((d) => d.data().userId === user.uid)?.data();
    const myAttLabel = myTodayRecord
      ? myTodayRecord.checkOutAt ? "Done" : "Live"
      : "Open";

    const activeProjects = projectsDocs.filter((d) => (d.data().status || "active") !== "completed").length;

    const usersMap = new Map(
      usersDocs.map((d) => [d.id, { id: d.id, ...d.data() }])
    );
    if (!usersMap.has(user.uid)) {
      usersMap.set(user.uid, { id: user.uid, ...profile, email: user.email });
    }

    const loginRows = [...usersMap.values()]
      .sort((a, b) => (toDateSafe(b.lastLoginAt)?.getTime() || 0) - (toDateSafe(a.lastLoginAt)?.getTime() || 0))
      .slice(0, 8);

    const signInLogs = logsDocs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((l) => l.action === "auth.signin")
      .sort((a, b) => (toDateSafe(b.createdAt)?.getTime() || 0) - (toDateSafe(a.createdAt)?.getTime() || 0))
      .slice(0, 8);

    const myMeta = profile?.lastSessionMeta || {};
    const myBrowser = detectBrowserName(myMeta.userAgent);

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
          <div class="stat-value">${isStaff ? todayAttendance : escapeHtml(myAttLabel)}</div>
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
          <h3>Current Session &amp; Login Details</h3>
          <span class="badge status-active">${escapeHtml((profile?.lastLoginMethod || "session").toUpperCase())}</span>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-top:12px;">
          <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
            <div class="muted-text" style="font-size:12px;">Signed-In Account</div>
            <div style="font-weight:700;margin-top:4px;">${escapeHtml(profile?.fullName || user.email || user.uid)}</div>
            <div class="muted-text" style="font-size:12px;">${escapeHtml(user.email || "-")}</div>
          </div>
          <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
            <div class="muted-text" style="font-size:12px;">Last Login Time</div>
            <div style="font-weight:700;margin-top:4px;">${escapeHtml(formatDateTimeSafe(profile?.lastLoginAt))}</div>
            <div class="muted-text" style="font-size:12px;">Role: ${escapeHtml(role)}</div>
          </div>
          <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
            <div class="muted-text" style="font-size:12px;">Device &amp; Browser</div>
            <div style="font-weight:700;margin-top:4px;">${escapeHtml(myMeta.platform || navigator.platform || "Unknown")} · ${escapeHtml(myBrowser)}</div>
            <div class="muted-text" style="font-size:12px;">Screen: ${escapeHtml(myMeta.screen || "-")}</div>
          </div>
          <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
            <div class="muted-text" style="font-size:12px;">Locale &amp; Mode</div>
            <div style="font-weight:700;margin-top:4px;">${escapeHtml(myMeta.language || navigator.language || "en")}</div>
            <div class="muted-text" style="font-size:12px;">Today Logs: ${todayAttendance}</div>
          </div>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px;">
          <button type="button" class="btn-primary" data-dash-route="profile">Open Profile &amp; Reset Password</button>
          <button type="button" class="btn-ghost" data-dash-route="attendance">Attendance</button>
          <button type="button" class="btn-ghost" data-dash-route="leaves">Leaves</button>
          <button type="button" class="btn-ghost" data-dash-route="salary">Salary &amp; Payslips</button>
        </div>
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
                            <td>${escapeHtml(item.name)}</td>
                            <td>${escapeHtml(item.company)}</td>
                            <td>${escapeHtml(item.followUpDate.toLocaleDateString("en-US"))}</td>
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

      <section class="glass-card p-24 mt-20">
        <div class="section-header">
          <h3>${isStaff ? "Team Login Details" : "My Login History"}</h3>
          <span class="muted-text">${loginRows.length} account(s)</span>
        </div>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Role</th>
                <th>Method</th>
                <th>Platform / Browser</th>
                <th>Last Login</th>
              </tr>
            </thead>
            <tbody>
              ${
                loginRows.length === 0
                  ? `<tr><td colspan="5" class="muted-text">No login records found.</td></tr>`
                  : loginRows
                      .map((u) => {
                        const meta = u.lastSessionMeta || {};
                        return `
                          <tr>
                            <td>${escapeHtml(u.fullName || u.email || u.id)}</td>
                            <td>${escapeHtml(u.role || "employee")}</td>
                            <td>${escapeHtml(u.lastLoginMethod || u.provider || "password")}</td>
                            <td>${escapeHtml(`${meta.platform || "-"} · ${detectBrowserName(meta.userAgent)}`)}</td>
                            <td>${escapeHtml(formatDateTimeSafe(u.lastLoginAt))}</td>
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
        <div class="section-header">
          <h3>Recent Sign-In Activity</h3>
          <span class="muted-text">${signInLogs.length} log(s)</span>
        </div>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Method</th>
                <th>Device</th>
                <th>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              ${
                signInLogs.length === 0
                  ? `<tr><td colspan="4" class="muted-text">No sign-in activity logs yet.</td></tr>`
                  : signInLogs
                      .map((log) => {
                        const u = usersMap.get(log.actorUid);
                        const meta = log.sessionMeta || {};
                        return `
                          <tr>
                            <td>${escapeHtml(u?.fullName || u?.email || log.actorUid || "-")}</td>
                            <td>${escapeHtml(log.details?.method || "session")}</td>
                            <td>${escapeHtml(`${meta.platform || "-"} · ${detectBrowserName(meta.userAgent)}`)}</td>
                            <td>${escapeHtml(formatDateTimeSafe(log.createdAt))}</td>
                          </tr>
                        `;
                      })
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </section>
    `;

    document.getElementById("viewAllLeadsBtn")?.addEventListener("click", () => navigateTo?.("leads"), { once: true });
    container.querySelectorAll("[data-dash-route]").forEach((btn) => {
      btn.addEventListener("click", () => navigateTo?.(btn.dataset.dashRoute), { once: true });
    });
  };

  document.getElementById("dashRefreshBtn")?.addEventListener("click", loadAndRender);
  document.getElementById("dashNewLeadBtn")?.addEventListener("click", () => navigateTo?.("leads"));
  await loadAndRender();
}
