// Corporate Helpdesk tickets module for Webnocks CRM (create, reply, status, erase/delete)
import { db } from "./firebase-config.js";
import { logActivity } from "./auth.js";
import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  where,
  serverTimestamp,
  arrayUnion
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const TICKET_CATEGORIES = [
  "IT & Access",
  "Domain & Email",
  "Payroll & VPI",
  "Hardware",
  "HR & Policy",
  "Corporate Ops"
];

const TICKET_PRIORITIES = ["low", "medium", "high", "urgent"];
const TICKET_STATUSES = ["open", "in_progress", "resolved", "closed"];

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function statusBadge(status) {
  const s = (status || "open").toLowerCase();
  if (s === "resolved" || s === "closed") return `<span class="badge badge-approved">${escapeHtml(s)}</span>`;
  if (s === "in_progress") return `<span class="badge badge-pending">${escapeHtml(s)}</span>`;
  return `<span class="badge badge-rejected">${escapeHtml(s)}</span>`;
}

export async function render({ container, actionsEl, user, profile }) {
  const role = profile.role || "employee";
  const isStaff = role === "admin" || role === "management";
  const isAdmin = role === "admin";
  let statusFilter = "ALL";
  let searchTerm = "";

  actionsEl.innerHTML = `
    <select id="hdStatusFilter" class="input-field input-sm" aria-label="Filter Tickets">
      <option value="ALL">All Statuses</option>
      ${TICKET_STATUSES.map((s) => `<option value="${s}">${s}</option>`).join("")}
    </select>
    <button type="button" id="hdRefreshBtn" class="btn-ghost">Refresh</button>
  `;

  const loadTickets = async () => {
    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading corporate helpdesk tickets...</p></section>`;

    const ticketsQuery = isStaff
      ? collection(db, "tickets")
      : query(collection(db, "tickets"), where("createdBy", "==", user.uid));

    const [ticketsSnap, usersSnap] = await Promise.all([
      getDocs(ticketsQuery),
      isStaff ? getDocs(collection(db, "users")) : Promise.resolve({ docs: [] })
    ]);

    const nameMap = new Map(
      usersSnap.docs.map((d) => [d.id, d.data().fullName || d.data().email || d.id])
    );

    const allTickets = ticketsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const filtered = allTickets.filter((t) => {
      const matchesStatus = statusFilter === "ALL" || (t.status || "open") === statusFilter;
      const hay = `${t.subject || ""} ${t.category || ""} ${t.description || ""} ${t.ticketCode || ""}`.toLowerCase();
      const matchesSearch = !searchTerm || hay.includes(searchTerm.toLowerCase());
      return matchesStatus && matchesSearch;
    });

    const openCount = allTickets.filter((t) => t.status === "open" || t.status === "in_progress").length;
    const urgentCount = allTickets.filter((t) => t.priority === "urgent" && t.status !== "closed").length;

    container.innerHTML = `
      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">Total Tickets</div>
          <div class="stat-value">${allTickets.length}</div>
          <div class="stat-meta">Corporate queue</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Active / Open</div>
          <div class="stat-value">${openCount}</div>
          <div class="stat-meta">Awaiting resolution</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Urgent Open</div>
          <div class="stat-value ${urgentCount > 0 ? "text-danger" : ""}">${urgentCount}</div>
          <div class="stat-meta">Priority escalation</div>
        </article>
      </section>

      <section class="glass-card p-24 mt-20">
        <h3>Raise Corporate Helpdesk Ticket</h3>
        <form id="ticketForm" class="lead-form-grid mt-12">
          <input name="subject" class="input-field" placeholder="Subject (e.g. CRM Domain Access / VPN)" required />
          <select name="category" class="input-field">
            ${TICKET_CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join("")}
          </select>
          <select name="priority" class="input-field">
            ${TICKET_PRIORITIES.map((p) => `<option value="${p}">${p.toUpperCase()}</option>`).join("")}
          </select>
          <input name="department" class="input-field" value="${escapeHtml(profile.department || "Operations")}" placeholder="Department" />
          <input name="description" class="input-field span-2" placeholder="Describe the corporate issue or request..." required />
          <button type="submit" class="btn-primary">Create Ticket</button>
        </form>
        <div id="hdFeedback" class="mt-12 muted-text"></div>
      </section>

      <section class="glass-card p-16 mt-20 filter-bar">
        <input id="hdSearchInput" class="input-field" placeholder="Search ticket ID, subject, category..." value="${escapeHtml(searchTerm)}" />
      </section>

      <section class="glass-card p-24 mt-20">
        <div class="section-header">
          <h3>Corporate Tickets</h3>
          <span class="muted-text small-text">${isAdmin ? "Admin can erase/delete corporate tickets" : "Staff can update status & reply"}</span>
        </div>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                <th>Ticket</th>
                <th>Subject &amp; Category</th>
                ${isStaff ? "<th>Requester</th>" : ""}
                <th>Priority</th>
                <th>Status</th>
                <th>Replies</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length === 0
                  ? `<tr><td colspan="${isStaff ? 7 : 6}" class="muted-text">No corporate helpdesk tickets found.</td></tr>`
                  : filtered.map((t) => {
                      const replies = Array.isArray(t.replies) ? t.replies : [];
                      return `
                        <tr data-ticket-id="${escapeHtml(t.id)}">
                          <td><code>${escapeHtml(t.ticketCode || t.id.slice(0, 8).toUpperCase())}</code></td>
                          <td>
                            <div><strong>${escapeHtml(t.subject || "-")}</strong></div>
                            <div class="muted-text small-text">${escapeHtml(t.category || "Corporate Ops")} • ${escapeHtml(t.description || "")}</div>
                          </td>
                          ${isStaff ? `<td>${escapeHtml(nameMap.get(t.createdBy) || t.createdBy || "-")}</td>` : ""}
                          <td>${escapeHtml((t.priority || "medium").toUpperCase())}</td>
                          <td>
                            ${
                              isStaff
                                ? `
                                  <select class="input-field input-sm hd-status-select">
                                    ${TICKET_STATUSES.map((s) => `<option value="${s}" ${s === (t.status || "open") ? "selected" : ""}>${s}</option>`).join("")}
                                  </select>
                                `
                                : statusBadge(t.status)
                            }
                          </td>
                          <td>${replies.length}</td>
                          <td class="action-cell">
                            <button type="button" class="btn-ghost btn-sm hd-reply-btn">Reply</button>
                            ${
                              isAdmin
                                ? `<button type="button" class="btn-ghost btn-sm hd-erase-btn">Erase</button>`
                                : ""
                            }
                          </td>
                        </tr>
                      `;
                    }).join("")
              }
            </tbody>
          </table>
        </div>
      </section>
    `;

    document.getElementById("ticketForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const ticketCode = `TKT-${Math.floor(100000 + Math.random() * 900000)}`;

      const ref = await addDoc(collection(db, "tickets"), {
        ticketCode,
        subject: String(fd.get("subject") || "").trim(),
        category: String(fd.get("category") || "Corporate Ops"),
        priority: String(fd.get("priority") || "medium"),
        department: String(fd.get("department") || "Operations").trim(),
        description: String(fd.get("description") || "").trim(),
        status: "open",
        replies: [],
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      await logActivity(user.uid, "ticket.create", "ticket", ref.id, { ticketCode });
      document.getElementById("hdFeedback").textContent = `Ticket ${ticketCode} created.`;
      e.target.reset();
      await loadTickets();
    });

    document.getElementById("hdSearchInput")?.addEventListener("input", (e) => {
      searchTerm = e.target.value;
      loadTickets();
    });

    container.querySelectorAll(".hd-status-select").forEach((sel) => {
      sel.addEventListener("change", async () => {
        if (!isStaff) return;
        const ticketId = sel.closest("tr")?.dataset.ticketId;
        if (!ticketId) return;
        await updateDoc(doc(db, "tickets", ticketId), {
          status: sel.value,
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "ticket.status", "ticket", ticketId, { status: sel.value });
        await loadTickets();
      });
    });

    container.querySelectorAll(".hd-reply-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ticketId = btn.closest("tr")?.dataset.ticketId;
        if (!ticketId) return;
        const message = (window.prompt("Enter reply / update note:") || "").trim();
        if (!message) return;

        await updateDoc(doc(db, "tickets", ticketId), {
          replies: arrayUnion({
            by: user.uid,
            authorName: profile.fullName || profile.email || "Member",
            message,
            at: new Date().toISOString()
          }),
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "ticket.reply", "ticket", ticketId);
        await loadTickets();
      });
    });

    container.querySelectorAll(".hd-erase-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isAdmin) return;
        const row = btn.closest("tr");
        const ticketId = row?.dataset.ticketId;
        const target = allTickets.find((t) => t.id === ticketId);
        if (!ticketId) return;

        const ok = window.confirm(
          `Erase corporate ticket ${target?.ticketCode || ticketId} permanently? This action will be logged.`
        );
        if (!ok) return;

        await deleteDoc(doc(db, "tickets", ticketId));
        await logActivity(user.uid, "ticket.erase", "ticket", ticketId, {
          ticketCode: target?.ticketCode || null,
          subject: target?.subject || null
        });
        await loadTickets();
      });
    });
  };

  document.getElementById("hdStatusFilter")?.addEventListener("change", (e) => {
    statusFilter = e.target.value;
    loadTickets();
  }, { once: true });

  document.getElementById("hdRefreshBtn")?.addEventListener("click", loadTickets, { once: true });

  await loadTickets();
}
