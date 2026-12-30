// Admin control module: approvals, invite codes, activity logs, and backups
import { db } from "./firebase-config.js";
import { logActivity } from "./auth.js";
import {
  collection,
  getDocs,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

function generateInviteCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const block = (len) =>
    Array.from({ length: len }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  return `WN-${block(4)}-${block(4)}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function safeGetDocs(qOrCol) {
  try {
    return await getDocs(qOrCol);
  } catch {
    return { docs: [] };
  }
}

export async function render({ container, actionsEl, user, profile }) {
  const role = String(profile?.role || "").toLowerCase();
  if (role !== "admin") {
    container.innerHTML = `
      <section class="glass-card p-24">
        <h2>Access Denied</h2>
        <p class="muted-text">Only administrators can access Admin Control.</p>
      </section>
    `;
    return;
  }

  actionsEl.innerHTML = `
    <button type="button" id="adminBackupBtn" class="btn-ghost" style="white-space:nowrap;">Export Backup (JSON)</button>
    <button type="button" id="adminRefreshBtn" class="btn-primary" style="white-space:nowrap;">Refresh</button>
  `;

  const setNotice = (msg, isError = false) => {
    const el = document.getElementById("adminNotice");
    if (!el) return;
    el.textContent = msg;
    el.style.display = msg ? "block" : "none";
    el.style.color = isError ? "#991b1b" : "#0f766e";
    el.style.background = isError ? "#fef2f2" : "#f0fdfa";
    el.style.borderColor = isError ? "#fca5a5" : "#99f6e4";
  };

  const loadData = async () => {
    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading admin records...</p></section>`;

    let usersSnap;
    let codesSnap;
    let logsSnap;

    try {
      [usersSnap, codesSnap, logsSnap] = await Promise.all([
        getDocs(collection(db, "users")),
        safeGetDocs(collection(db, "employeeCodes")),
        safeGetDocs(query(collection(db, "activityLogs"), orderBy("createdAt", "desc"), limit(50)))
      ]);
    } catch (err) {
      container.innerHTML = `
        <section class="glass-card p-24">
          <h3>Admin Control Unavailable</h3>
          <p class="text-danger mt-8">${escapeHtml(err?.message || "Missing or insufficient permissions.")}</p>
          <button type="button" id="adminRetryBtn" class="btn-primary mt-12">Retry</button>
        </section>
      `;
      document.getElementById("adminRetryBtn")?.addEventListener("click", loadData, { once: true });
      return;
    }

    const users = usersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const codes = codesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const logs = logsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    container.innerHTML = `
      <div id="adminNotice" style="display:none;padding:12px 16px;border-radius:12px;border:1px solid #99f6e4;font-size:13px;font-weight:600;margin-bottom:16px;"></div>

      <section class="glass-card p-24">
        <h3>Generate Employee Invite Code</h3>
        <form id="inviteCodeForm" class="inline-form mt-12">
          <input id="inviteEmail" type="email" class="input-field" placeholder="employee@webnocks.work" required />
          <input id="inviteExpiryDays" type="number" class="input-field" min="1" max="90" value="7" title="Expiry in days" required />
          <button type="submit" class="btn-primary">Generate Code</button>
        </form>
        <div id="inviteCodeResult" class="mt-12 muted-text"></div>
      </section>

      <section class="glass-card p-24 mt-20">
        <h3>User Approvals &amp; Access Control</h3>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${users
                .map((u) => {
                  const currentRole = String(u.role || "employee").toLowerCase();
                  return `
                    <tr data-uid="${escapeHtml(u.id)}">
                      <td>${escapeHtml(u.fullName || "-")}</td>
                      <td>${escapeHtml(u.email || "-")}</td>
                      <td>
                        <select class="input-field input-sm role-select" style="width:auto;">
                          <option value="employee" ${currentRole === "employee" ? "selected" : ""}>employee</option>
                          <option value="management" ${currentRole === "management" ? "selected" : ""}>management</option>
                          <option value="admin" ${currentRole === "admin" ? "selected" : ""}>admin</option>
                        </select>
                      </td>
                      <td><span class="badge status-${escapeHtml(u.status || "pending")}">${escapeHtml(u.status || "pending")}</span></td>
                      <td class="action-cell">
                        <button type="button" class="btn-ghost btn-sm" data-user-action="approve">Approve</button>
                        <button type="button" class="btn-ghost btn-sm" data-user-action="disable">Disable</button>
                        <button type="button" class="btn-ghost btn-sm" data-user-action="remove">Remove</button>
                      </td>
                    </tr>
                  `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </section>

      <section class="glass-card p-24 mt-20">
        <h3>Employee Invite Codes</h3>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Email</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${codes
                .map(
                  (c) => `
                    <tr data-code-id="${escapeHtml(c.id)}">
                      <td><code>${escapeHtml(c.code || c.id)}</code></td>
                      <td>${escapeHtml(c.email || "-")}</td>
                      <td>${escapeHtml(c.status || "active")}</td>
                      <td>
                        ${
                          c.status === "active"
                            ? `<button type="button" class="btn-ghost btn-sm" data-code-action="cancel">Cancel</button>`
                            : `<span class="muted-text">-</span>`
                        }
                      </td>
                    </tr>
                  `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </section>

      <section class="glass-card p-24 mt-20">
        <h3>Activity Log (Latest 50)</h3>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                <th>Action</th>
                <th>Target</th>
                <th>Actor UID</th>
              </tr>
            </thead>
            <tbody>
              ${logs
                .map(
                  (l) => `
                    <tr>
                      <td>${escapeHtml(l.action || "-")}</td>
                      <td>${escapeHtml(`${l.targetType || ""}:${l.targetId || ""}`)}</td>
                      <td><code>${escapeHtml(l.actorUid || "-")}</code></td>
                    </tr>
                  `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </section>
    `;

    document.getElementById("inviteCodeForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const email = e.target.inviteEmail.value.trim().toLowerCase();
        const days = Math.max(1, Math.min(90, Number(e.target.inviteExpiryDays.value || 7)));
        const code = generateInviteCode();
        const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

        await setDoc(doc(db, "employeeCodes", code), {
          code,
          email,
          status: "active",
          usedBy: null,
          expiresAt,
          createdBy: user.uid,
          createdAt: serverTimestamp()
        });

        await logActivity(user.uid, "invite_code.create", "employeeCode", code, { email, days });
        document.getElementById("inviteCodeResult").innerHTML =
          `Generated single-use code for <strong>${escapeHtml(email)}</strong>: <code>${escapeHtml(code)}</code>`;
        await loadData();
      } catch (err) {
        setNotice(err?.message || "Failed to generate invite code.", true);
      }
    });

    container.querySelectorAll(".role-select").forEach((sel) => {
      sel.addEventListener("change", async () => {
        const tr = sel.closest("tr");
        const uid = tr?.dataset.uid;
        if (!uid) return;
        try {
          const nextRole = sel.value;
          await updateDoc(doc(db, "users", uid), { role: nextRole, updatedAt: serverTimestamp() });
          await logActivity(user.uid, "user.role_update", "user", uid, { role: nextRole });
          setNotice(`Updated role for ${uid} to ${nextRole}.`);
        } catch (err) {
          setNotice(err?.message || "Failed to update role.", true);
        }
      });
    });

    container.querySelectorAll("[data-user-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const tr = btn.closest("tr");
        const uid = tr?.dataset.uid;
        if (!uid) return;
        const action = btn.dataset.userAction;
        const chosenRole = tr?.querySelector(".role-select")?.value;

        try {
          if (action === "approve") {
            const payload = { status: "active", updatedAt: serverTimestamp() };
            if (chosenRole) payload.role = chosenRole;
            await updateDoc(doc(db, "users", uid), payload);
            await logActivity(user.uid, "user.approve", "user", uid, { role: chosenRole });
            setNotice("User approved and activated.");
          } else if (action === "disable") {
            await updateDoc(doc(db, "users", uid), { status: "disabled", updatedAt: serverTimestamp() });
            await logActivity(user.uid, "user.disable", "user", uid);
            setNotice("User disabled.");
          } else if (action === "remove") {
            await deleteDoc(doc(db, "users", uid));
            await logActivity(user.uid, "user.remove", "user", uid);
            setNotice("User removed.");
          }
          await loadData();
        } catch (err) {
          setNotice(err?.message || "Action failed.", true);
        }
      });
    });

    container.querySelectorAll("[data-code-action='cancel']").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const codeId = btn.closest("tr")?.dataset.codeId;
        if (!codeId) return;
        try {
          await updateDoc(doc(db, "employeeCodes", codeId), {
            status: "cancelled",
            cancelledAt: serverTimestamp()
          });
          await logActivity(user.uid, "invite_code.cancel", "employeeCode", codeId);
          await loadData();
        } catch (err) {
          setNotice(err?.message || "Failed to cancel code.", true);
        }
      });
    });
  };

  document.getElementById("adminRefreshBtn")?.addEventListener("click", () => {
    loadData();
  });

  document.getElementById("adminBackupBtn")?.addEventListener("click", async () => {
    const collectionsToExport = [
      "users",
      "leads",
      "projects",
      "attendance",
      "attendanceBreaks",
      "attendanceCorrections",
      "leaves",
      "salaries",
      "invoices",
      "performance",
      "tickets",
      "announcements",
      "activityLogs"
    ];

    const payload = { exportedAt: new Date().toISOString(), collections: {} };
    for (const colName of collectionsToExport) {
      const snap = await safeGetDocs(collection(db, colName));
      payload.collections[colName] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `webnocks-crm-backup-${dateStamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    await logActivity(user.uid, "backup.export", "system", "full_json");
    setNotice("Backup JSON exported.");
  });

  await loadData();
}
