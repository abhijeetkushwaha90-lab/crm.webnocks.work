// Executive reports and CSV export module for Webnocks CRM
import { db } from "./firebase-config.js";
import { logActivity } from "./auth.js";
import { collection, getDocs } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function downloadCsv(filename, rows) {
  const csv = rows
    .map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export async function render({ container, actionsEl, user, profile }) {
  const role = profile.role || "employee";
  const isStaff = role === "admin" || role === "management";

  actionsEl.innerHTML = `
    <button type="button" id="repRefreshBtn" class="btn-ghost">Refresh</button>
  `;

  const loadSummary = async () => {
    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading executive report counts...</p></section>`;

    let counts = { leads: 0, attendance: 0, leaves: 0, invoices: 0 };
    if (isStaff) {
      const [leadsSnap, attSnap, leavesSnap, invSnap] = await Promise.all([
        getDocs(collection(db, "leads")),
        getDocs(collection(db, "attendance")),
        getDocs(collection(db, "leaves")),
        getDocs(collection(db, "invoices")).catch(() => ({ size: 0 }))
      ]);
      counts = {
        leads: leadsSnap.size,
        attendance: attSnap.size,
        leaves: leavesSnap.size,
        invoices: invSnap.size || 0
      };
    }

    container.innerHTML = `
      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">Leads Records</div>
          <div class="stat-value">${counts.leads}</div>
          <div class="stat-meta">Pipeline export ready</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Attendance Logs</div>
          <div class="stat-value">${counts.attendance}</div>
          <div class="stat-meta">Check-in/out history</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Leave Requests</div>
          <div class="stat-value">${counts.leaves}</div>
          <div class="stat-meta">Approvals &amp; balances</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Invoices</div>
          <div class="stat-value">${counts.invoices}</div>
          <div class="stat-meta">Billing ledger</div>
        </article>
      </section>

      <section class="glass-card p-24 mt-20">
        <h3>Executive CSV Exports</h3>
        <p class="muted-text mt-8">
          ${
            isStaff
              ? "Download CSV snapshots for leadership review."
              : "Restricted to Admin and Management roles."
          }
        </p>
        ${
          isStaff
            ? `
              <div class="action-cell mt-16">
                <button type="button" id="expLeadsBtn" class="btn-primary">Export Leads CSV</button>
                <button type="button" id="expAttBtn" class="btn-ghost">Export Attendance CSV</button>
                <button type="button" id="expLeavesBtn" class="btn-ghost">Export Leaves CSV</button>
                <button type="button" id="expInvBtn" class="btn-ghost">Export Invoices CSV</button>
              </div>
            `
            : ""
        }
        <div id="repStatus" class="mt-16 muted-text"></div>
      </section>
    `;

    const exportCollection = async (colName, headers, mapRow, fileName) => {
      const statusEl = document.getElementById("repStatus");
      if (!isStaff) {
        if (statusEl) statusEl.textContent = "Access denied.";
        return;
      }
      const snap = await getDocs(collection(db, colName));
      const rows = [headers];
      snap.docs.forEach((d) => rows.push(mapRow(d.id, d.data())));
      downloadCsv(fileName, rows);
      await logActivity(user.uid, "report.export_csv", "report", colName, { count: snap.size });
      if (statusEl) statusEl.textContent = `Exported ${escapeHtml(snap.size)} ${escapeHtml(colName)} rows.`;
    };

    document.getElementById("expLeadsBtn")?.addEventListener("click", () =>
      exportCollection(
        "leads",
        ["ID", "Name", "Company", "Stage", "Value"],
        (id, d) => [id, d.name || "", d.company || "", d.stage || "", d.value || 0],
        "webnocks-leads-2026.csv"
      )
    );

    document.getElementById("expAttBtn")?.addEventListener("click", () =>
      exportCollection(
        "attendance",
        ["ID", "User ID", "Date", "Status", "Check In", "Check Out"],
        (id, d) => [id, d.userId || "", d.dateKey || "", d.status || "", d.checkIn || "", d.checkOut || ""],
        "webnocks-attendance-2026.csv"
      )
    );

    document.getElementById("expLeavesBtn")?.addEventListener("click", () =>
      exportCollection(
        "leaves",
        ["ID", "User ID", "Type", "Start Date", "End Date", "Days", "Status"],
        (id, d) => [id, d.userId || "", d.leaveType || "", d.startDate || "", d.endDate || "", d.days || 0, d.status || ""],
        "webnocks-leaves-2026.csv"
      )
    );

    document.getElementById("expInvBtn")?.addEventListener("click", () =>
      exportCollection(
        "invoices",
        ["ID", "Number", "Type", "Client", "Total", "Currency", "Status"],
        (id, d) => [id, d.docNumber || "", d.docType || "", d.clientName || "", d.total || 0, d.currency || "USD", d.status || ""],
        "webnocks-invoices-2026.csv"
      )
    );
  };

  document.getElementById("repRefreshBtn")?.addEventListener("click", loadSummary, { once: true });
  await loadSummary();
}
