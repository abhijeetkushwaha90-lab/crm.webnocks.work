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

function escapeCsvCell(value) {
  const str = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

function computeNetPay({ basic, hra, allowances, vpiBonus, deductions }) {
  const gross =
    Number(basic || 0) +
    Number(hra || 0) +
    Number(allowances || 0) +
    Number(vpiBonus || 0);
  const net = Math.max(0, gross - Number(deductions || 0));
  return { gross, net };
}

function formatMoney(amount, currency = "USD") {
  const code = String(currency || "USD").toUpperCase();
  const sym = CURRENCY_SYMBOLS[code] || "$";
  return `${sym}${Number(amount || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

export async function render({ container, actionsEl, user, profile }) {
  const role = String(profile.role || "employee").toLowerCase();
  const isAdmin = role === "admin";
  const isManagement = role === "admin" || role === "management";
  const now = new Date();
  let selectedMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  const bindTopActions = () => {
    actionsEl.innerHTML = `
      <input id="salMonthFilter" type="month" class="input-field input-sm" style="width:auto;" value="${escapeHtml(selectedMonth)}" />
      <button type="button" id="salExportCsvBtn" class="btn-ghost" style="white-space:nowrap;">Export CSV</button>
      <button type="button" id="salRefreshBtn" class="btn-ghost" style="white-space:nowrap;">Refresh</button>
    `;

    document.getElementById("salMonthFilter")?.addEventListener("change", (e) => {
      selectedMonth = e.target.value || "";
      loadSalaries();
    });

    document.getElementById("salRefreshBtn")?.addEventListener("click", () => {
      loadSalaries();
    });
  };

  const loadSalaries = async () => {
    bindTopActions();
    container.innerHTML = `
      <section class="glass-card p-24">
        <p class="muted-text">Loading salary &amp; payslip records...</p>
      </section>
    `;

    const salQuery = isManagement
      ? collection(db, "salaries")
      : query(collection(db, "salaries"), where("userId", "==", user.uid));

    let salSnap;
    let usersSnap = { docs: [] };

    try {
      [salSnap, usersSnap] = await Promise.all([
        getDocs(salQuery),
        isManagement ? getDocs(collection(db, "users")) : Promise.resolve({ docs: [] })
      ]);
    } catch (err) {
      container.innerHTML = `
        <section class="glass-card p-24">
          <h3>Salary Module Unavailable</h3>
          <p class="text-danger mt-8">${escapeHtml(err?.message || "Failed to load salary records.")}</p>
          <button type="button" id="salRetryBtn" class="btn-primary mt-12">Retry</button>
        </section>
      `;
      document.getElementById("salRetryBtn")?.addEventListener("click", loadSalaries, { once: true });
      return;
    }

    const teamUsers = usersSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((u) => (u.status || "active") === "active");
    const nameMap = new Map(teamUsers.map((u) => [u.id, u.fullName || u.email || u.id]));
    nameMap.set(user.uid, profile.fullName || profile.email || nameMap.get(user.uid) || user.uid);

    const allRecords = salSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const filtered = allRecords
      .filter((r) => !selectedMonth || (r.payPeriod || "").startsWith(selectedMonth))
      .sort((a, b) => (b.payPeriod || "").localeCompare(a.payPeriod || ""));

    const activeCurrency = filtered[0]?.currency || "INR";
    const totalGross = filtered.reduce((sum, r) => sum + Number(r.grossPay || 0), 0);
    const totalNet = filtered.reduce((sum, r) => sum + Number(r.netPay || 0), 0);
    const totalVpi = filtered.reduce((sum, r) => sum + Number(r.vpiBonus || 0), 0);
    const paidCount = filtered.filter((r) => r.status === "paid").length;

    container.innerHTML = `
      <section class="stats-grid">
        <article class="glass-card stat-card" style="border-left:4px solid #0f766e;">
          <div class="stat-label">${isManagement ? "Payroll Net Total" : "My Net Pay"}</div>
          <div class="stat-value">${escapeHtml(formatMoney(totalNet, activeCurrency))}</div>
          <div class="stat-meta">Period: ${escapeHtml(selectedMonth || "All")} · Gross ${escapeHtml(formatMoney(totalGross, activeCurrency))}</div>
        </article>
        <article class="glass-card stat-card" style="border-left:4px solid #0284c7;">
          <div class="stat-label">VPI Bonus Included</div>
          <div class="stat-value">${escapeHtml(formatMoney(totalVpi, activeCurrency))}</div>
          <div class="stat-meta">Performance variable pay</div>
        </article>
        <article class="glass-card stat-card" style="border-left:4px solid #d97706;">
          <div class="stat-label">Payslips Issued</div>
          <div class="stat-value">${filtered.length}</div>
          <div class="stat-meta">Paid: ${paidCount} · Pending/Draft: ${Math.max(0, filtered.length - paidCount)}</div>
        </article>
      </section>

      ${
        isAdmin
          ? `
            <section class="glass-card p-24 mt-20">
              <div class="section-header">
                <div>
                  <h3>Generate / Record Salary Slip</h3>
                  <p class="muted-text small-text" style="margin-top:4px;">Enter components below; Gross and Net Pay calculate automatically.</p>
                </div>
                <span class="badge" style="background:#f0fdfa;color:#0f766e;border:1px solid #99f6e4;">Admin Compensation Suite</span>
              </div>

              <form id="salaryForm" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px;margin-top:16px;">
                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
                  Employee
                  <select name="userId" class="input-field" required>
                    <option value="">Select Employee...</option>
                    ${teamUsers.map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.fullName || u.email)}</option>`).join("")}
                  </select>
                </label>

                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
                  Pay Period
                  <input name="payPeriod" type="month" class="input-field" value="${escapeHtml(selectedMonth)}" required />
                </label>

                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
                  Currency
                  <select name="currency" class="input-field">
                    <option value="INR" selected>INR (₹)</option>
                    <option value="USD">USD ($)</option>
                    <option value="AUD">AUD (A$)</option>
                    <option value="CAD">CAD (C$)</option>
                  </select>
                </label>

                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
                  Basic Pay
                  <input name="basic" type="number" min="0" step="0.01" class="input-field" placeholder="e.g. 40000" required />
                </label>

                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
                  HRA (House Rent Allowance)
                  <input name="hra" type="number" min="0" step="0.01" class="input-field" value="0" />
                </label>

                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
                  Other Allowances
                  <input name="allowances" type="number" min="0" step="0.01" class="input-field" value="0" />
                </label>

                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
                  VPI Bonus
                  <input name="vpiBonus" type="number" min="0" step="0.01" class="input-field" value="0" />
                </label>

                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
                  Deductions (Tax / PF / TDS)
                  <input name="deductions" type="number" min="0" step="0.01" class="input-field" value="0" />
                </label>

                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
                  Bank / Transfer Ref (optional)
                  <input name="bankRef" class="input-field" placeholder="UTR / NEFT / Wire Ref" />
                </label>

                <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
                  Payment Status
                  <select name="status" class="input-field">
                    <option value="draft">Draft</option>
                    <option value="paid">Paid</option>
                  </select>
                </label>

                <div style="grid-column:1 / -1;display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;padding:14px 16px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;">
                  <div style="display:flex;gap:20px;flex-wrap:wrap;font-size:13px;">
                    <span>Gross: <strong id="salLiveGross">₹0.00</strong></span>
                    <span>Deductions: <strong id="salLiveDed">₹0.00</strong></span>
                    <span style="color:#0f766e;">Net Payable: <strong id="salLiveNet">₹0.00</strong></span>
                  </div>
                  <button type="submit" class="btn-primary">Save Payslip</button>
                </div>
              </form>
              <div id="salFeedback" class="mt-12 muted-text"></div>
            </section>
          `
          : ""
      }

      <section class="glass-card p-24 mt-20">
        <div class="section-header">
          <div>
            <h3>Payslips &amp; Compensation History</h3>
            <p class="muted-text small-text" style="margin-top:4px;">Private records · Print-ready executive payslip view</p>
          </div>
        </div>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                ${isManagement ? "<th>Employee</th>" : ""}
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
                  ? `<tr><td colspan="${isManagement ? 8 : 7}" class="muted-text">No salary records found for ${escapeHtml(selectedMonth || "this filter")}.</td></tr>`
                  : filtered.map((r) => {
                      const curr = r.currency || "USD";
                      const st = (r.status || "draft").toLowerCase();
                      const badgeStyle =
                        st === "paid"
                          ? "background:#dcfce7;color:#166534;border:1px solid #86efac;"
                          : "background:#fef3c7;color:#92400e;border:1px solid #fcd34d;";
                      return `
                        <tr data-sal-id="${escapeHtml(r.id)}">
                          ${isManagement ? `<td><strong>${escapeHtml(nameMap.get(r.userId) || r.userId)}</strong></td>` : ""}
                          <td>${escapeHtml(r.payPeriod || "-")}</td>
                          <td>${escapeHtml(formatMoney(r.grossPay, curr))}</td>
                          <td>${escapeHtml(formatMoney(r.vpiBonus, curr))}</td>
                          <td>${escapeHtml(formatMoney(r.deductions, curr))}</td>
                          <td><strong style="color:#0f766e;">${escapeHtml(formatMoney(r.netPay, curr))}</strong></td>
                          <td><span class="badge" style="${badgeStyle}">${escapeHtml(st)}</span></td>
                          <td class="action-cell">
                            <button type="button" class="btn-ghost btn-sm sal-view-btn">Payslip</button>
                            ${
                              isAdmin && st !== "paid"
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

    const salaryForm = document.getElementById("salaryForm");
    if (salaryForm) {
      const updateLiveTotals = () => {
        const curr = salaryForm.currency?.value || "INR";
        const { gross, net } = computeNetPay({
          basic: salaryForm.basic?.value,
          hra: salaryForm.hra?.value,
          allowances: salaryForm.allowances?.value,
          vpiBonus: salaryForm.vpiBonus?.value,
          deductions: salaryForm.deductions?.value
        });
        const ded = Math.max(0, Number(salaryForm.deductions?.value || 0));
        const grossEl = document.getElementById("salLiveGross");
        const dedEl = document.getElementById("salLiveDed");
        const netEl = document.getElementById("salLiveNet");
        if (grossEl) grossEl.textContent = formatMoney(gross, curr);
        if (dedEl) dedEl.textContent = formatMoney(ded, curr);
        if (netEl) netEl.textContent = formatMoney(net, curr);
      };

      ["currency", "basic", "hra", "allowances", "vpiBonus", "deductions"].forEach((name) => {
        salaryForm[name]?.addEventListener("input", updateLiveTotals);
        salaryForm[name]?.addEventListener("change", updateLiveTotals);
      });
      updateLiveTotals();

      salaryForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!isAdmin) return;
        const feedbackEl = document.getElementById("salFeedback");
        try {
          const fd = new FormData(e.target);
          const targetUserId = String(fd.get("userId") || "");
          const payPeriod = String(fd.get("payPeriod") || "");
          const currency = String(fd.get("currency") || "INR");
          const basic = Math.max(0, Number(fd.get("basic") || 0));
          const hra = Math.max(0, Number(fd.get("hra") || 0));
          const allowances = Math.max(0, Number(fd.get("allowances") || 0));
          const vpiBonus = Math.max(0, Number(fd.get("vpiBonus") || 0));
          const deductions = Math.max(0, Number(fd.get("deductions") || 0));
          const bankRef = String(fd.get("bankRef") || "").trim();
          const status = String(fd.get("status") || "draft");
          const { gross, net } = computeNetPay({ basic, hra, allowances, vpiBonus, deductions });

          if (!targetUserId || !payPeriod) {
            if (feedbackEl) feedbackEl.textContent = "Please select an employee and pay period.";
            return;
          }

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

          await logActivity(user.uid, "salary.create", "salary", ref.id, {
            userId: targetUserId,
            payPeriod,
            netPay: net
          });
          if (feedbackEl) feedbackEl.textContent = "Payslip saved successfully.";
          e.target.reset();
          updateLiveTotals();
          await loadSalaries();
        } catch (err) {
          if (feedbackEl) feedbackEl.textContent = err?.message || "Failed to save payslip.";
        }
      });
    }

    document.getElementById("salExportCsvBtn")?.addEventListener("click", async () => {
      const headers = [
        "Employee",
        "Period",
        "Currency",
        "Basic",
        "HRA",
        "Allowances",
        "VPI Bonus",
        "Gross Pay",
        "Deductions",
        "Net Pay",
        "Status",
        "Bank Ref"
      ];
      const rows = filtered.map((r) => [
        nameMap.get(r.userId) || r.userId,
        r.payPeriod || "-",
        r.currency || "USD",
        Number(r.basic || 0),
        Number(r.hra || 0),
        Number(r.allowances || 0),
        Number(r.vpiBonus || 0),
        Number(r.grossPay || 0),
        Number(r.deductions || 0),
        Number(r.netPay || 0),
        r.status || "draft",
        r.bankRef || ""
      ]);
      const csv = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n");
      const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `webnocks-payslips-${selectedMonth || "all"}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      await logActivity(user.uid, "salary.export_csv", "salary", selectedMonth || "all", { rows: rows.length });
    });

    container.querySelectorAll(".sal-paid-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isAdmin) return;
        const salId = btn.closest("tr")?.dataset.salId;
        if (!salId) return;
        try {
          await updateDoc(doc(db, "salaries", salId), {
            status: "paid",
            paidAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
          await logActivity(user.uid, "salary.mark_paid", "salary", salId);
          await loadSalaries();
        } catch (err) {
          alert(err?.message || "Failed to mark payslip as paid.");
        }
      });
    });

    container.querySelectorAll(".sal-view-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const salId = btn.closest("tr")?.dataset.salId;
        const rec = filtered.find((r) => r.id === salId);
        const preview = document.getElementById("payslipPreview");
        if (!rec || !preview) return;
        const curr = rec.currency || "USD";
        const empName = isManagement ? (nameMap.get(rec.userId) || rec.userId) : (profile.fullName || profile.email);

        preview.classList.remove("hidden");
        preview.innerHTML = `
          <div class="section-header">
            <div>
              <h3>Webnocks — Official Payslip</h3>
              <div class="muted-text small-text">Employee: ${escapeHtml(empName)} · Period: ${escapeHtml(rec.payPeriod)} · Ref: ${escapeHtml(rec.bankRef || "N/A")}</div>
            </div>
            <button type="button" id="printPayslipBtn" class="btn-primary btn-sm">Print / Save PDF</button>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;margin-top:16px;">
            <div style="padding:16px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;">
              <h4 style="margin:0 0 10px;">Earnings</h4>
              <table class="data-table">
                <tbody>
                  <tr><td>Basic Pay</td><td>${escapeHtml(formatMoney(rec.basic, curr))}</td></tr>
                  <tr><td>HRA</td><td>${escapeHtml(formatMoney(rec.hra, curr))}</td></tr>
                  <tr><td>Allowances</td><td>${escapeHtml(formatMoney(rec.allowances, curr))}</td></tr>
                  <tr><td>VPI Bonus</td><td>${escapeHtml(formatMoney(rec.vpiBonus, curr))}</td></tr>
                  <tr><td><strong>Gross Earnings</strong></td><td><strong>${escapeHtml(formatMoney(rec.grossPay, curr))}</strong></td></tr>
                </tbody>
              </table>
            </div>
            <div style="padding:16px;border-radius:12px;background:#f0fdfa;border:1px solid #99f6e4;">
              <h4 style="margin:0 0 10px;">Deductions &amp; Net</h4>
              <table class="data-table">
                <tbody>
                  <tr><td>Deductions (Tax/PF/TDS)</td><td>-${escapeHtml(formatMoney(rec.deductions, curr))}</td></tr>
                  <tr><td>Status</td><td>${escapeHtml((rec.status || "draft").toUpperCase())}</td></tr>
                  <tr><td><strong>Net Payable</strong></td><td><strong style="color:#0f766e;">${escapeHtml(formatMoney(rec.netPay, curr))}</strong></td></tr>
                </tbody>
              </table>
            </div>
          </div>
        `;
        document.getElementById("printPayslipBtn")?.addEventListener("click", () => window.print());
        preview.scrollIntoView({ behavior: "smooth" });
      });
    });
  };

  await loadSalaries();
}
