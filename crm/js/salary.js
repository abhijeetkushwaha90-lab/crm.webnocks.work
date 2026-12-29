// Salary structures, VPI bonus calculation, and printable payslips module for Webnocks CRM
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

function computeNetPay({ basic, hra, allowances, vpiBonus, deductions }) {
  const gross = Number(basic || 0) + Number(hra || 0) + Number(allowances || 0) + Number(vpiBonus || 0);
  const net = Math.max(0, gross - Number(deductions || 0));
  return { gross, net };
}

function formatMoney(amount, currency = "USD") {
  const sym = CURRENCY_SYMBOLS[currency] || "$";
  return `${sym}${Number(amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export async function render({ container, actionsEl, user, profile }) {
  const isAdmin = profile.role === "admin";
  let selectedMonth = new Date().toISOString().slice(0, 7);

  actionsEl.innerHTML = `
    <input id="salMonthFilter" type="month" class="input-field input-sm" value="${escapeHtml(selectedMonth)}" />
    <button type="button" id="salRefreshBtn" class="btn-ghost">Refresh</button>
  `;

  const loadSalaries = async () => {
    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading salary &amp; payslip records...</p></section>`;

    const salQuery = isAdmin
      ? collection(db, "salaries")
      : query(collection(db, "salaries"), where("userId", "==", user.uid));

    const [salSnap, usersSnap] = await Promise.all([
      getDocs(salQuery),
      isAdmin ? getDocs(collection(db, "users")) : Promise.resolve({ docs: [] })
    ]);

    const teamUsers = usersSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((u) => u.status === "active");
    const nameMap = new Map(teamUsers.map((u) => [u.id, u.fullName || u.email || u.id]));

    const allRecords = salSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const filtered = allRecords
      .filter((r) => !selectedMonth || (r.payPeriod || "").startsWith(selectedMonth))
      .sort((a, b) => (b.payPeriod || "").localeCompare(a.payPeriod || ""));

    const totalNet = filtered.reduce((sum, r) => sum + Number(r.netPay || 0), 0);
    const totalVpi = filtered.reduce((sum, r) => sum + Number(r.vpiBonus || 0), 0);
    const paidCount = filtered.filter((r) => r.status === "paid").length;

    container.innerHTML = `
      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">${isAdmin ? "Payroll Net Total" : "My Net Pay"}</div>
          <div class="stat-value">${formatMoney(totalNet, filtered[0]?.currency || "USD")}</div>
          <div class="stat-meta">Period: ${escapeHtml(selectedMonth || "All")}</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">VPI Bonus Included</div>
          <div class="stat-value">${formatMoney(totalVpi, filtered[0]?.currency || "USD")}</div>
          <div class="stat-meta">Performance variable pay</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Payslips Issued</div>
          <div class="stat-value">${filtered.length}</div>
          <div class="stat-meta">Paid: ${paidCount}</div>
        </article>
      </section>

      ${
        isAdmin
          ? `
            <section class="glass-card p-24 mt-20">
              <h3>Generate / Record Salary Slip</h3>
              <form id="salaryForm" class="lead-form-grid mt-12">
                <select name="userId" class="input-field" required>
                  <option value="">Select Employee...</option>
                  ${teamUsers.map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.fullName || u.email)}</option>`).join("")}
                </select>
                <input name="payPeriod" type="month" class="input-field" value="${escapeHtml(selectedMonth)}" required />
                <select name="currency" class="input-field">
                  <option value="USD">USD ($)</option>
                  <option value="INR">INR (₹)</option>
                  <option value="AUD">AUD (A$)</option>
                  <option value="CAD">CAD (C$)</option>
                </select>
                <input name="basic" type="number" min="0" step="0.01" class="input-field" placeholder="Basic Pay" required />
                <input name="hra" type="number" min="0" step="0.01" class="input-field" placeholder="HRA" value="0" />
                <input name="allowances" type="number" min="0" step="0.01" class="input-field" placeholder="Allowances" value="0" />
                <input name="vpiBonus" type="number" min="0" step="0.01" class="input-field" placeholder="VPI Bonus" value="0" />
                <input name="deductions" type="number" min="0" step="0.01" class="input-field" placeholder="Deductions (Tax/PF/TDS)" value="0" />
                <input name="bankRef" class="input-field" placeholder="Bank / Transfer Ref (optional)" />
                <select name="status" class="input-field">
                  <option value="draft">Draft</option>
                  <option value="paid">Paid</option>
                </select>
                <button type="submit" class="btn-primary">Save Payslip</button>
              </form>
              <div id="salFeedback" class="mt-12 muted-text"></div>
            </section>
          `
          : ""
      }

      <section class="glass-card p-24 mt-20">
        <div class="section-header">
          <h3>Payslips &amp; Compensation History</h3>
          <span class="muted-text small-text">Private records • Print-ready slip view</span>
        </div>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                ${isAdmin ? "<th>Employee</th>" : ""}
                <th>Period</th>
                <th>Gross Pay</th>
                <th>VPI Bonus</th>
                <th>Deductions</th>
                <th>Net Pay</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length === 0
                  ? `<tr><td colspan="${isAdmin ? 8 : 7}" class="muted-text">No salary records found for ${escapeHtml(selectedMonth)}.</td></tr>`
                  : filtered.map((r) => {
                      const curr = r.currency || "USD";
                      return `
                        <tr data-sal-id="${escapeHtml(r.id)}">
                          ${isAdmin ? `<td>${escapeHtml(nameMap.get(r.userId) || r.userId)}</td>` : ""}
                          <td>${escapeHtml(r.payPeriod || "-")}</td>
                          <td>${escapeHtml(formatMoney(r.grossPay, curr))}</td>
                          <td>${escapeHtml(formatMoney(r.vpiBonus, curr))}</td>
                          <td>${escapeHtml(formatMoney(r.deductions, curr))}</td>
                          <td><strong>${escapeHtml(formatMoney(r.netPay, curr))}</strong></td>
                          <td><span class="badge status-${escapeHtml(r.status || "draft")}">${escapeHtml(r.status || "draft")}</span></td>
                          <td class="action-cell">
                            <button type="button" class="btn-ghost btn-sm sal-view-btn">Payslip</button>
                            ${
                              isAdmin && r.status !== "paid"
                                ? `<button type="button" class="btn-primary btn-sm sal-paid-btn">Mark Paid</button>`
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

      <section id="payslipPreview" class="glass-card p-24 mt-20 hidden"></section>
    `;

    document.getElementById("salaryForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!isAdmin) return;
      const fd = new FormData(e.target);
      const targetUserId = String(fd.get("userId") || "");
      const payPeriod = String(fd.get("payPeriod") || "");
      const currency = String(fd.get("currency") || "USD");
      const basic = Math.max(0, Number(fd.get("basic") || 0));
      const hra = Math.max(0, Number(fd.get("hra") || 0));
      const allowances = Math.max(0, Number(fd.get("allowances") || 0));
      const vpiBonus = Math.max(0, Number(fd.get("vpiBonus") || 0));
      const deductions = Math.max(0, Number(fd.get("deductions") || 0));
      const bankRef = String(fd.get("bankRef") || "").trim();
      const status = String(fd.get("status") || "draft");
      const { gross, net } = computeNetPay({ basic, hra, allowances, vpiBonus, deductions });

      const ref = await addDoc(collection(db, "salaries"), {
        userId: targetUserId,
        payPeriod,
        currency,
        basic,
        hra,
        allowances,
        vpiBonus,
        deductions,
        grossPay: gross,
        netPay: net,
        bankRef,
        status,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      await logActivity(user.uid, "salary.create", "salary", ref.id, { userId: targetUserId, payPeriod, netPay: net });
      document.getElementById("salFeedback").textContent = "Payslip saved.";
      e.target.reset();
      await loadSalaries();
    });

    container.querySelectorAll(".sal-paid-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isAdmin) return;
        const salId = btn.closest("tr")?.dataset.salId;
        if (!salId) return;
        await updateDoc(doc(db, "salaries", salId), {
          status: "paid",
          paidAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "salary.mark_paid", "salary", salId);
        await loadSalaries();
      });
    });

    container.querySelectorAll(".sal-view-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const salId = btn.closest("tr")?.dataset.salId;
        const rec = filtered.find((r) => r.id === salId);
        const preview = document.getElementById("payslipPreview");
        if (!rec || !preview) return;
        const curr = rec.currency || "USD";
        const empName = isAdmin ? (nameMap.get(rec.userId) || rec.userId) : (profile.fullName || profile.email);

        preview.classList.remove("hidden");
        preview.innerHTML = `
          <div class="section-header">
            <div>
              <h3>Webnocks — Official Payslip</h3>
              <div class="muted-text small-text">Employee: ${escapeHtml(empName)} • Period: ${escapeHtml(rec.payPeriod)}</div>
            </div>
            <button type="button" id="printPayslipBtn" class="btn-primary btn-sm">Print / Save PDF</button>
          </div>
          <div class="table-wrap mt-16">
            <table class="data-table">
              <tbody>
                <tr><td>Basic Pay</td><td>${escapeHtml(formatMoney(rec.basic, curr))}</td></tr>
                <tr><td>HRA</td><td>${escapeHtml(formatMoney(rec.hra, curr))}</td></tr>
                <tr><td>Allowances</td><td>${escapeHtml(formatMoney(rec.allowances, curr))}</td></tr>
                <tr><td>VPI Bonus</td><td>${escapeHtml(formatMoney(rec.vpiBonus, curr))}</td></tr>
                <tr><td>Gross Earnings</td><td><strong>${escapeHtml(formatMoney(rec.grossPay, curr))}</strong></td></tr>
                <tr><td>Deductions</td><td>-${escapeHtml(formatMoney(rec.deductions, curr))}</td></tr>
                <tr><td>Net Payable</td><td><strong>${escapeHtml(formatMoney(rec.netPay, curr))}</strong></td></tr>
              </tbody>
            </table>
          </div>
        `;
        document.getElementById("printPayslipBtn")?.addEventListener("click", () => window.print());
        preview.scrollIntoView({ behavior: "smooth" });
      });
    });
  };

  document.getElementById("salMonthFilter")?.addEventListener("change", (e) => {
    selectedMonth = e.target.value;
    loadSalaries();
  }, { once: true });

  document.getElementById("salRefreshBtn")?.addEventListener("click", loadSalaries, { once: true });

  await loadSalaries();
}
