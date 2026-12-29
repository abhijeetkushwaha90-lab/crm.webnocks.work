// Team and Employee Directory module for Webnocks CRM
import { db } from "./firebase-config.js";
import { logActivity } from "./auth.js";
import {
  collection,
  getDocs,
  updateDoc,
  doc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const COUNTRIES = ["IND", "US", "AUS", "CAN"];
const ROLES = ["employee", "management", "admin"];
const STATUSES = ["active", "pending", "pending_code_verification", "disabled"];

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function render({ container, actionsEl, user, profile }) {
  const isAdmin = profile.role === "admin";
  let searchQuery = "";
  let statusFilter = "ALL";

  actionsEl.innerHTML = `
    <button type="button" id="empRefreshBtn" class="btn-ghost">Refresh</button>
  `;

  const loadEmployees = async () => {
    container.innerHTML = `
      <section class="glass-card p-24">
        <p class="muted-text">Loading team directory...</p>
      </section>
    `;

    const snap = await getDocs(collection(db, "users"));
    const members = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const filtered = members.filter((m) => {
      const matchesStatus = statusFilter === "ALL" || (m.status || "pending") === statusFilter;
      const hay = `${m.fullName || ""} ${m.email || ""} ${m.department || ""} ${m.country || ""}`.toLowerCase();
      const matchesSearch = !searchQuery || hay.includes(searchQuery.toLowerCase());
      return matchesStatus && matchesSearch;
    });

    const activeCount = members.filter((m) => m.status === "active").length;
    const pendingCount = members.filter((m) => (m.status || "").startsWith("pending")).length;

    container.innerHTML = `
      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">Total Members</div>
          <div class="stat-value">${members.length}</div>
          <div class="stat-meta">Registered accounts</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Active Team</div>
          <div class="stat-value">${activeCount}</div>
          <div class="stat-meta">Verified &amp; enabled</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Pending Review</div>
          <div class="stat-value">${pendingCount}</div>
          <div class="stat-meta">Awaiting approval/code</div>
        </article>
      </section>

      <section class="glass-card p-16 mt-20 filter-bar">
        <input id="empSearchInput" class="input-field" placeholder="Search name, email, department, country..." value="${escapeHtml(searchQuery)}" />
        <select id="empStatusFilter" class="input-field">
          <option value="ALL">All Statuses</option>
          ${STATUSES.map((s) => `<option value="${s}" ${statusFilter === s ? "selected" : ""}>${s}</option>`).join("")}
        </select>
      </section>

      <section class="glass-card p-24 mt-20">
        <div class="section-header">
          <h3>Team Directory</h3>
          <span class="muted-text small-text">${isAdmin ? "Admin can edit role, region, department, and status" : "Read-only directory"}</span>
        </div>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Department</th>
                <th>Country</th>
                <th>Role</th>
                <th>Status</th>
                ${isAdmin ? "<th>Save</th>" : ""}
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length === 0
                  ? `<tr><td colspan="${isAdmin ? 7 : 6}" class="muted-text">No matching team members found.</td></tr>`
                  : filtered.map((m) => `
                      <tr data-uid="${escapeHtml(m.id)}">
                        <td>${escapeHtml(m.fullName || "-")}</td>
                        <td>${escapeHtml(m.email || "-")}</td>
                        <td>
                          ${
                            isAdmin
                              ? `<input class="input-field input-sm emp-dept" value="${escapeHtml(m.department || "Operations")}" />`
                              : escapeHtml(m.department || "Operations")
                          }
                        </td>
                        <td>
                          ${
                            isAdmin
                              ? `<select class="input-field input-sm emp-country">
                                  ${COUNTRIES.map((c) => `<option value="${c}" ${(m.country || "IND") === c ? "selected" : ""}>${c}</option>`).join("")}
                                </select>`
                              : escapeHtml(m.country || "IND")
                          }
                        </td>
                        <td>
                          ${
                            isAdmin
                              ? `<select class="input-field input-sm emp-role">
                                  ${ROLES.map((r) => `<option value="${r}" ${(m.role || "employee") === r ? "selected" : ""}>${r}</option>`).join("")}
                                </select>`
                              : escapeHtml(m.role || "employee")
                          }
                        </td>
                        <td>
                          ${
                            isAdmin
                              ? `<select class="input-field input-sm emp-status">
                                  ${STATUSES.map((s) => `<option value="${s}" ${(m.status || "pending") === s ? "selected" : ""}>${s}</option>`).join("")}
                                </select>`
                              : `<span class="badge status-${escapeHtml(m.status || "pending")}">${escapeHtml(m.status || "pending")}</span>`
                          }
                        </td>
                        ${
                          isAdmin
                            ? `<td><button type="button" class="btn-primary btn-sm emp-save-btn">Save</button></td>`
                            : ""
                        }
                      </tr>
                    `).join("")
              }
            </tbody>
          </table>
        </div>
        <div id="empFeedback" class="mt-12 muted-text"></div>
      </section>
    `;

    document.getElementById("empSearchInput")?.addEventListener("input", (e) => {
      searchQuery = e.target.value;
      loadEmployees();
    });

    document.getElementById("empStatusFilter")?.addEventListener("change", (e) => {
      statusFilter = e.target.value;
      loadEmployees();
    });

    container.querySelectorAll(".emp-save-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isAdmin) return;
        const row = btn.closest("tr");
        const uid = row?.dataset.uid;
        if (!uid) return;

        const department = row.querySelector(".emp-dept")?.value.trim() || "Operations";
        const country = row.querySelector(".emp-country")?.value || "IND";
        const role = row.querySelector(".emp-role")?.value || "employee";
        const status = row.querySelector(".emp-status")?.value || "active";

        await updateDoc(doc(db, "users", uid), {
          department,
          country,
          role,
          status,
          updatedAt: serverTimestamp()
        });

        await logActivity(user.uid, "employee.update", "user", uid, { department, country, role, status });
        const fb = document.getElementById("empFeedback");
        if (fb) fb.textContent = `Updated profile for ${uid}.`;
      });
    });
  };

  document.getElementById("empRefreshBtn")?.addEventListener("click", loadEmployees, { once: true });
  await loadEmployees();
}
