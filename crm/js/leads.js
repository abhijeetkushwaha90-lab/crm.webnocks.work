// Leads CRM module: CRUD, duplicate guards, CSV import/export, pipeline board, and history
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
  serverTimestamp,
  arrayUnion
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LEAD_STATUSES = [
  "New",
  "Contacted",
  "Replied",
  "Meeting",
  "Proposal",
  "Won",
  "Lost"
];

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function normalizeEmail(val) {
  return (val || "").trim().toLowerCase();
}

function normalizeWebsite(val) {
  return (val || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
}

function isOverdue(lead) {
  if (!lead.nextFollowUp) return false;
  const status = (lead.status || "").toLowerCase();
  if (status === "won" || status === "lost") return false;
  const dt = typeof lead.nextFollowUp.toDate === "function"
    ? lead.nextFollowUp.toDate()
    : new Date(lead.nextFollowUp);
  return !Number.isNaN(dt.getTime()) && dt < new Date();
}

function toCsvValue(val) {
  const str = String(val ?? "");
  return `"${str.replace(/"/g, '""')}"`;
}

function parseCsvLine(line) {
  const cells = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"') {
      current += '"';
      i += 1;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export async function render({ container, actionsEl, user, profile }) {
  const role = profile.role || "employee";
  const isStaff = role === "admin" || role === "management";
  let viewMode = "board";
  let statusFilter = "ALL";
  let searchTerm = "";

  actionsEl.innerHTML = `
    <button type="button" id="leadViewToggleBtn" class="btn-ghost">Table View</button>
    <button type="button" id="leadExportCsvBtn" class="btn-ghost">Export CSV</button>
    ${isStaff ? `<label class="btn-ghost file-btn">Import CSV<input id="leadImportCsvInput" type="file" accept=".csv,text/csv" hidden /></label>` : ""}
  `;

  const loadWorkspace = async () => {
    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading leads pipeline...</p></section>`;

    const leadsQuery = isStaff
      ? collection(db, "leads")
      : query(collection(db, "leads"), where("assignedTo", "==", user.uid));

    const [leadsSnap, usersSnap] = await Promise.all([
      getDocs(leadsQuery),
      isStaff ? getDocs(collection(db, "users")) : Promise.resolve({ docs: [] })
    ]);

    const leads = leadsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const teamMembers = usersSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((u) => u.status === "active");

    const memberMap = new Map(teamMembers.map((m) => [m.id, m.fullName || m.email]));

    const filteredLeads = leads.filter((lead) => {
      const matchesStatus = statusFilter === "ALL" || lead.status === statusFilter;
      const hay = `${lead.name || ""} ${lead.company || ""} ${lead.email || ""} ${lead.website || ""}`.toLowerCase();
      const matchesSearch = !searchTerm || hay.includes(searchTerm.toLowerCase());
      return matchesStatus && matchesSearch;
    });

    const boardHtml = `
      <div class="pipeline-grid">
        ${LEAD_STATUSES.map((status) => {
          const items = filteredLeads.filter((l) => (l.status || "New") === status);
          return `
            <section class="glass-card pipeline-col">
              <header class="pipeline-col-header">
                <span>${status}</span>
                <span class="badge">${items.length}</span>
              </header>
              <div class="pipeline-cards">
                ${
                  items.length === 0
                    ? `<p class="muted-text small-text">No leads</p>`
                    : items
                        .map((lead) => {
                          const overdue = isOverdue(lead);
                          return `
                            <article class="lead-card ${overdue ? "lead-overdue" : ""}" data-lead-id="${escapeHtml(lead.id)}">
                              <div class="lead-card-title">${escapeHtml(lead.name || "Untitled")}</div>
                              <div class="muted-text small-text">${escapeHtml(lead.company || "-")} • ${escapeHtml(lead.country || "-")}</div>
                              <div class="small-text mt-8">${escapeHtml(lead.email || "")}</div>
                              <div class="small-text muted-text">Owner: ${escapeHtml(memberMap.get(lead.assignedTo) || lead.assignedTo || "Unassigned")}</div>
                              <div class="lead-card-actions mt-12">
                                <select class="input-field input-sm lead-status-select" aria-label="Status">
                                  ${LEAD_STATUSES.map(
                                    (s) => `<option value="${s}" ${s === (lead.status || "New") ? "selected" : ""}>${s}</option>`
                                  ).join("")}
                                </select>
                                ${
                                  isStaff
                                    ? `
                                      <select class="input-field input-sm lead-assign-select" aria-label="Assign to">
                                        <option value="">Assign...</option>
                                        ${teamMembers
                                          .map(
                                            (m) =>
                                              `<option value="${escapeHtml(m.id)}" ${m.id === lead.assignedTo ? "selected" : ""}>${escapeHtml(m.fullName || m.email)}</option>`
                                          )
                                          .join("")}
                                      </select>
                                    `
                                    : ""
                                }
                              </div>
                            </article>
                          `;
                        })
                        .join("")
                }
              </div>
            </section>
          `;
        }).join("")}
      </div>
    `;

    const tableHtml = `
      <section class="glass-card p-24">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Company</th>
                <th>Website</th>
                <th>Email</th>
                <th>Source</th>
                <th>Status</th>
                <th>Assigned To</th>
                <th>Follow-Up</th>
              </tr>
            </thead>
            <tbody>
              ${filteredLeads
                .map((lead) => {
                  const overdue = isOverdue(lead);
                  const followUpText = lead.nextFollowUp
                    ? (typeof lead.nextFollowUp.toDate === "function"
                        ? lead.nextFollowUp.toDate()
                        : new Date(lead.nextFollowUp)
                      ).toLocaleDateString("en-US")
                    : "-";
                  return `
                    <tr class="${overdue ? "row-overdue" : ""}">
                      <td>${escapeHtml(lead.name || "-")}</td>
                      <td>${escapeHtml(lead.company || "-")}</td>
                      <td>${escapeHtml(lead.website || "-")}</td>
                      <td>${escapeHtml(lead.email || "-")}</td>
                      <td>${escapeHtml(lead.source || "-")}</td>
                      <td>${escapeHtml(lead.status || "New")}</td>
                      <td>${escapeHtml(memberMap.get(lead.assignedTo) || lead.assignedTo || "-")}</td>
                      <td>${escapeHtml(followUpText)}</td>
                    </tr>
                  `;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </section>
    `;

    container.innerHTML = `
      <section class="glass-card p-24">
        <h3>Add New Lead</h3>
        <form id="addLeadForm" class="lead-form-grid mt-12">
          <input name="name" class="input-field" placeholder="Full Name" required />
          <input name="company" class="input-field" placeholder="Company" required />
          <input name="website" class="input-field" placeholder="Website (e.g. client.com)" required />
          <input name="email" type="email" class="input-field" placeholder="Email" required />
          <input name="phone" class="input-field" placeholder="Phone" />
          <input name="country" class="input-field" placeholder="Country" />
          <input name="source" class="input-field" placeholder="Source (LinkedIn, Ads, Referral)" />
          <select name="status" class="input-field">
            ${LEAD_STATUSES.map((s) => `<option value="${s}">${s}</option>`).join("")}
          </select>
          <input name="nextFollowUp" type="date" class="input-field" />
          ${
            isStaff
              ? `
                <select name="assignedTo" class="input-field">
                  <option value="${escapeHtml(user.uid)}">Assign to Me</option>
                  ${teamMembers
                    .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.fullName || m.email)}</option>`)
                    .join("")}
                </select>
              `
              : `<input type="hidden" name="assignedTo" value="${escapeHtml(user.uid)}" />`
          }
          <input name="notes" class="input-field span-2" placeholder="Notes" />
          <button type="submit" class="btn-primary">Save Lead</button>
        </form>
        <div id="leadFeedback" class="mt-12 muted-text"></div>
      </section>

      <section class="glass-card p-16 mt-20 filter-bar">
        <input id="leadSearchInput" class="input-field" placeholder="Search name, company, email, website..." value="${escapeHtml(searchTerm)}" />
        <select id="leadStatusFilter" class="input-field">
          <option value="ALL">All Statuses</option>
          ${LEAD_STATUSES.map((s) => `<option value="${s}" ${statusFilter === s ? "selected" : ""}>${s}</option>`).join("")}
        </select>
      </section>

      <div class="mt-20">
        ${viewMode === "board" ? boardHtml : tableHtml}
      </div>
    `;

    const createLeadRecord = async (payload) => {
      const emailNorm = normalizeEmail(payload.email);
      const websiteNorm = normalizeWebsite(payload.website);

      const allSnap = await getDocs(collection(db, "leads"));
      const duplicate = allSnap.docs.some((d) => {
        const data = d.data();
        return (
          (emailNorm && normalizeEmail(data.email) === emailNorm) ||
          (websiteNorm && normalizeWebsite(data.website) === websiteNorm)
        );
      });

      if (duplicate) {
        throw new Error("Duplicate lead blocked: email or website already exists.");
      }

      const assignedTo = isStaff ? (payload.assignedTo || user.uid) : user.uid;
      const docRef = await addDoc(collection(db, "leads"), {
        name: (payload.name || "").trim(),
        company: (payload.company || "").trim(),
        website: websiteNorm,
        email: emailNorm,
        phone: (payload.phone || "").trim(),
        country: (payload.country || "").trim(),
        source: (payload.source || "Inbound").trim(),
        status: LEAD_STATUSES.includes(payload.status) ? payload.status : "New",
        assignedTo,
        nextFollowUp: payload.nextFollowUp ? new Date(`${payload.nextFollowUp}T09:00:00`) : null,
        notes: (payload.notes || "").trim(),
        history: [
          {
            type: "created",
            by: user.uid,
            note: `Lead created with status ${payload.status || "New"}`,
            at: new Date().toISOString()
          }
        ],
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      await logActivity(user.uid, "lead.create", "lead", docRef.id, { email: emailNorm, website: websiteNorm });
    };

    document.getElementById("addLeadForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const feedback = document.getElementById("leadFeedback");
      const formData = new FormData(e.target);
      const payload = Object.fromEntries(formData.entries());

      try {
        await createLeadRecord(payload);
        feedback.textContent = "Lead saved successfully.";
        e.target.reset();
        await loadWorkspace();
      } catch (err) {
        feedback.textContent = err?.message || "Failed to save lead.";
      }
    });

    document.getElementById("leadSearchInput")?.addEventListener("input", (e) => {
      searchTerm = e.target.value;
      loadWorkspace();
    });

    document.getElementById("leadStatusFilter")?.addEventListener("change", (e) => {
      statusFilter = e.target.value;
      loadWorkspace();
    });

    container.querySelectorAll(".lead-status-select").forEach((sel) => {
      sel.addEventListener("change", async () => {
        const leadId = sel.closest(".lead-card")?.dataset.leadId;
        if (!leadId) return;
        const nextStatus = sel.value;
        await updateDoc(doc(db, "leads", leadId), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
          history: arrayUnion({
            type: "status_change",
            by: user.uid,
            note: `Status updated to ${nextStatus}`,
            at: new Date().toISOString()
          })
        });
        await logActivity(user.uid, "lead.status", "lead", leadId, { status: nextStatus });
        await loadWorkspace();
      });
    });

    container.querySelectorAll(".lead-assign-select").forEach((sel) => {
      sel.addEventListener("change", async () => {
        const leadId = sel.closest(".lead-card")?.dataset.leadId;
        if (!leadId || !sel.value) return;
        await updateDoc(doc(db, "leads", leadId), {
          assignedTo: sel.value,
          updatedAt: serverTimestamp(),
          history: arrayUnion({
            type: "assigned",
            by: user.uid,
            note: `Assigned/transferred to ${sel.value}`,
            at: new Date().toISOString()
          })
        });
        await logActivity(user.uid, "lead.assign", "lead", leadId, { assignedTo: sel.value });
        await loadWorkspace();
      });
    });

    document.getElementById("leadViewToggleBtn")?.addEventListener("click", () => {
      viewMode = viewMode === "board" ? "table" : "board";
      document.getElementById("leadViewToggleBtn").textContent =
        viewMode === "board" ? "Table View" : "Pipeline Board";
      loadWorkspace();
    }, { once: true });

    document.getElementById("leadExportCsvBtn")?.addEventListener("click", () => {
      const headers = ["name", "company", "website", "email", "phone", "country", "source", "status", "assignedTo", "notes"];
      const rows = filteredLeads.map((l) => headers.map((h) => toCsvValue(l[h])).join(","));
      const csv = [headers.join(","), ...rows].join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `webnocks-leads-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    }, { once: true });

    document.getElementById("leadImportCsvInput")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file || !isStaff) return;
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter(Boolean);
      if (lines.length < 2) return;

      const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
      let imported = 0;
      let skipped = 0;

      for (let i = 1; i < lines.length; i += 1) {
        const vals = parseCsvLine(lines[i]);
        const row = Object.fromEntries(headers.map((h, idx) => [h, vals[idx] || ""]));
        try {
          await createLeadRecord(row);
          imported += 1;
        } catch {
          skipped += 1;
        }
      }

      document.getElementById("leadFeedback").textContent =
        `CSV import complete: ${imported} added, ${skipped} skipped (duplicates/invalid).`;
      await loadWorkspace();
    }, { once: true });
  };

  await loadWorkspace();
}
