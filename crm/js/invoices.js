// Proposals, quotes, and invoices module for Webnocks CRM
import { db } from "./firebase-config.js";
import { logActivity } from "./auth.js";
import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  doc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const INVOICE_STATUSES = ["draft", "sent", "paid", "overdue"];
const CURRENCY_SYMBOLS = {
  USD: "$",
  INR: "₹",
  AUD: "A$",
  CAD: "C$"
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatMoney(amount, currency = "USD") {
  const sym = CURRENCY_SYMBOLS[currency] || "$";
  return `${sym}${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

export async function render({ container, actionsEl, user, profile }) {
  const role = profile.role || "employee";
  const isStaff = role === "admin" || role === "management";
  let statusFilter = "ALL";

  actionsEl.innerHTML = `
    <select id="invStatusFilter" class="input-field input-sm" aria-label="Filter Invoices">
      <option value="ALL">All Statuses</option>
      ${INVOICE_STATUSES.map((s) => `<option value="${s}">${s}</option>`).join("")}
    </select>
    <button type="button" id="invRefreshBtn" class="btn-ghost">Refresh</button>
  `;

  const loadInvoices = async () => {
    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading proposals &amp; invoices...</p></section>`;

    let docs = [];
    try {
      const snap = await getDocs(collection(db, "invoices"));
      docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (err) {
      console.warn("Invoices read restricted:", err?.code || err);
    }

    const filtered = docs.filter(
      (inv) => statusFilter === "ALL" || (inv.status || "draft") === statusFilter
    );

    const totalBilled = filtered.reduce((sum, inv) => sum + Number(inv.total || 0), 0);
    const totalPaid = filtered
      .filter((inv) => inv.status === "paid")
      .reduce((sum, inv) => sum + Number(inv.total || 0), 0);
    const overdueCount = filtered.filter((inv) => inv.status === "overdue").length;
    const primaryCurrency = filtered[0]?.currency || "USD";

    container.innerHTML = `
      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">Total Billed</div>
          <div class="stat-value">${formatMoney(totalBilled, primaryCurrency)}</div>
          <div class="stat-meta">${filtered.length} records</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Collected (Paid)</div>
          <div class="stat-value">${formatMoney(totalPaid, primaryCurrency)}</div>
          <div class="stat-meta">Settled invoices</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Overdue</div>
          <div class="stat-value ${overdueCount > 0 ? "text-danger" : ""}">${overdueCount}</div>
          <div class="stat-meta">Needs follow-up</div>
        </article>
      </section>

      ${
        isStaff
          ? `
            <section class="glass-card p-24 mt-20">
              <h3>Create Proposal / Invoice</h3>
              <form id="invoiceForm" class="lead-form-grid mt-12">
                <input name="docNumber" class="input-field" placeholder="Invoice # (e.g. INV-2027-001)" required />
                <select name="docType" class="input-field">
                  <option value="invoice">Invoice</option>
                  <option value="proposal">Proposal</option>
                </select>
                <input name="clientName" class="input-field" placeholder="Client Name" required />
                <input name="clientEmail" type="email" class="input-field" placeholder="client@company.com" />
                <select name="currency" class="input-field">
                  <option value="USD">USD ($)</option>
                  <option value="INR">INR (₹)</option>
                  <option value="AUD">AUD (A$)</option>
                  <option value="CAD">CAD (C$)</option>
                </select>
                <input name="quantity" type="number" min="1" step="1" class="input-field" value="1" required />
                <input name="unitPrice" type="number" min="0" step="0.01" class="input-field" placeholder="Unit Price" required />
                <input name="taxPct" type="number" min="0" max="100" step="0.5" class="input-field" placeholder="Tax %" value="0" />
                <input name="dueDate" type="date" class="input-field" />
                <select name="status" class="input-field">
                  ${INVOICE_STATUSES.map((s) => `<option value="${s}">${s}</option>`).join("")}
                </select>
                <input name="description" class="input-field span-2" placeholder="Scope / Line item description" required />
                <button type="submit" class="btn-primary">Save Document</button>
              </form>
              <div id="invFeedback" class="mt-12 muted-text"></div>
            </section>
          `
          : ""
      }

      <section class="glass-card p-24 mt-20">
        <div class="section-header">
          <h3>Proposals &amp; Invoices</h3>
          <span class="muted-text small-text">${isStaff ? "Staff billing ledger" : "Restricted billing access"}</span>
        </div>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                <th>Number</th>
                <th>Type</th>
                <th>Client</th>
                <th>Total</th>
                <th>Due Date</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length === 0
                  ? `<tr><td colspan="7" class="muted-text">No proposals or invoices found.</td></tr>`
                  : filtered.map((inv) => `
                      <tr data-inv-id="${escapeHtml(inv.id)}">
                        <td><code>${escapeHtml(inv.docNumber || inv.id)}</code></td>
                        <td>${escapeHtml((inv.docType || "invoice").toUpperCase())}</td>
                        <td>${escapeHtml(inv.clientName || "-")}</td>
                        <td><strong>${escapeHtml(formatMoney(inv.total, inv.currency || "USD"))}</strong></td>
                        <td>${escapeHtml(inv.dueDate || "-")}</td>
                        <td>
                          ${
                            isStaff
                              ? `
                                <select class="input-field input-sm inv-status-select">
                                  ${INVOICE_STATUSES.map((s) => `<option value="${s}" ${s === (inv.status || "draft") ? "selected" : ""}>${s}</option>`).join("")}
                                </select>
                              `
                              : `<span class="badge status-${escapeHtml(inv.status || "draft")}">${escapeHtml(inv.status || "draft")}</span>`
                          }
                        </td>
                        <td><button type="button" class="btn-ghost btn-sm inv-view-btn">Preview</button></td>
                      </tr>
                    `).join("")
              }
            </tbody>
          </table>
        </div>
      </section>

      <section id="invoicePreview" class="glass-card p-24 mt-20 hidden"></section>
    `;

    document.getElementById("invoiceForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!isStaff) return;
      const fd = new FormData(e.target);
      const quantity = Math.max(1, Number(fd.get("quantity") || 1));
      const unitPrice = Math.max(0, Number(fd.get("unitPrice") || 0));
      const taxPct = Math.max(0, Number(fd.get("taxPct") || 0));
      const subtotal = quantity * unitPrice;
      const taxAmount = (subtotal * taxPct) / 100;
      const total = subtotal + taxAmount;

      const ref = await addDoc(collection(db, "invoices"), {
        docNumber: String(fd.get("docNumber") || "").trim().toUpperCase(),
        docType: String(fd.get("docType") || "invoice"),
        clientName: String(fd.get("clientName") || "").trim(),
        clientEmail: String(fd.get("clientEmail") || "").trim().toLowerCase(),
        currency: String(fd.get("currency") || "USD"),
        quantity,
        unitPrice,
        taxPct,
        subtotal,
        taxAmount,
        total,
        dueDate: String(fd.get("dueDate") || ""),
        status: String(fd.get("status") || "draft"),
        description: String(fd.get("description") || "").trim(),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      await logActivity(user.uid, "invoice.create", "invoice", ref.id, { total });
      document.getElementById("invFeedback").textContent = "Document saved.";
      e.target.reset();
      await loadInvoices();
    });

    container.querySelectorAll(".inv-status-select").forEach((sel) => {
      sel.addEventListener("change", async () => {
        if (!isStaff) return;
        const invId = sel.closest("tr")?.dataset.invId;
        if (!invId) return;
        await updateDoc(doc(db, "invoices", invId), {
          status: sel.value,
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "invoice.status", "invoice", invId, { status: sel.value });
        await loadInvoices();
      });
    });

    container.querySelectorAll(".inv-view-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const invId = btn.closest("tr")?.dataset.invId;
        const inv = filtered.find((d) => d.id === invId);
        const preview = document.getElementById("invoicePreview");
        if (!inv || !preview) return;
        const curr = inv.currency || "USD";

        preview.classList.remove("hidden");
        preview.innerHTML = `
          <div class="section-header">
            <div>
              <h3>Webnocks — ${(inv.docType || "invoice").toUpperCase()} (${escapeHtml(inv.docNumber || inv.id)})</h3>
              <div class="muted-text small-text">Client: ${escapeHtml(inv.clientName || "-")} • Due: ${escapeHtml(inv.dueDate || "-")}</div>
            </div>
            <button type="button" id="printInvBtn" class="btn-primary btn-sm">Print / Save PDF</button>
          </div>
          <p class="mt-12">${escapeHtml(inv.description || "")}</p>
          <div class="table-wrap mt-12">
            <table class="data-table">
              <tbody>
                <tr><td>Subtotal (${escapeHtml(inv.quantity || 1)} × ${escapeHtml(formatMoney(inv.unitPrice, curr))})</td><td>${escapeHtml(formatMoney(inv.subtotal, curr))}</td></tr>
                <tr><td>Tax (${escapeHtml(inv.taxPct || 0)}%)</td><td>${escapeHtml(formatMoney(inv.taxAmount, curr))}</td></tr>
                <tr><td>Total Amount</td><td><strong>${escapeHtml(formatMoney(inv.total, curr))}</strong></td></tr>
              </tbody>
            </table>
          </div>
        `;
        document.getElementById("printInvBtn")?.addEventListener("click", () => window.print());
        preview.scrollIntoView({ behavior: "smooth" });
      });
    });
  };

  document.getElementById("invStatusFilter")?.addEventListener("change", (e) => {
    statusFilter = e.target.value;
    loadInvoices();
  }, { once: true });

  document.getElementById("invRefreshBtn")?.addEventListener("click", loadInvoices, { once: true });

  await loadInvoices();
}
