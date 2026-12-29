// Final VIP MNC Leaves module: 10 leave types, Firestore-backed country/state policies,
// 2027 IND/US/AUS/Canada holiday calendars with Admin CRUD, Sat-Sun off, drawer, timeline, and VPI chart
import { db } from "./firebase-config.js";
import { logActivity } from "./auth.js";
import {
  collection,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LEAVE_TYPES = [
  { key: "casual", label: "Casual" },
  { key: "sick", label: "Sick" },
  { key: "earned", label: "Earned" },
  { key: "maternity", label: "Maternity" },
  { key: "paternity", label: "Paternity" },
  { key: "marriage", label: "Marriage" },
  { key: "bereavement", label: "Bereavement" },
  { key: "comp_off", label: "Comp-off" },
  { key: "unpaid", label: "Unpaid" },
  { key: "wfh", label: "Work From Home" }
];

const DEFAULT_POLICIES = {
  IND: {
    country: "India",
    state: "Delhi",
    quotas: {
      casual: 6,
      sick: 8,
      earned: 15,
      maternity: 182,
      paternity: 15,
      marriage: 5,
      bereavement: 5,
      comp_off: 6,
      unpaid: 30,
      wfh: 24
    }
  },
  US: {
    country: "United States",
    state: "Federal",
    quotas: {
      casual: 5,
      sick: 7,
      earned: 15,
      maternity: 84,
      paternity: 30,
      marriage: 3,
      bereavement: 5,
      comp_off: 5,
      unpaid: 30,
      wfh: 48
    }
  },
  AUS: {
    country: "Australia",
    state: "National",
    quotas: {
      casual: 4,
      sick: 10,
      earned: 20,
      maternity: 90,
      paternity: 14,
      marriage: 3,
      bereavement: 5,
      comp_off: 5,
      unpaid: 30,
      wfh: 36
    }
  },
  CAN: {
    country: "Canada",
    state: "Federal",
    quotas: {
      casual: 5,
      sick: 10,
      earned: 15,
      maternity: 120,
      paternity: 35,
      marriage: 3,
      bereavement: 5,
      comp_off: 5,
      unpaid: 30,
      wfh: 36
    }
  }
};

const DEFAULT_HOLIDAYS_2027 = {
  IND: [
    { date: "2027-01-26", name: "Republic Day" },
    { date: "2027-03-10", name: "Id-ul-Fitr" },
    { date: "2027-03-23", name: "Holi" },
    { date: "2027-03-26", name: "Good Friday" },
    { date: "2027-04-15", name: "Ram Navami" },
    { date: "2027-04-19", name: "Mahavir Jayanti" },
    { date: "2027-05-17", name: "Bakrid" },
    { date: "2027-05-20", name: "Buddha Purnima" },
    { date: "2027-06-16", name: "Muharram" },
    { date: "2027-08-15", name: "Independence Day / Milad-un-Nabi" },
    { date: "2027-08-25", name: "Janmashtami" },
    { date: "2027-10-02", name: "Gandhi Jayanti" },
    { date: "2027-10-09", name: "Dussehra" },
    { date: "2027-10-29", name: "Diwali" },
    { date: "2027-11-14", name: "Guru Nanak Jayanti" },
    { date: "2027-12-25", name: "Christmas" }
  ],
  US: [
    { date: "2027-01-01", name: "New Year" },
    { date: "2027-01-18", name: "MLK Day" },
    { date: "2027-02-15", name: "Washington's Birthday" },
    { date: "2027-05-31", name: "Memorial Day" },
    { date: "2027-06-18", name: "Juneteenth" },
    { date: "2027-07-05", name: "Independence Day" },
    { date: "2027-09-06", name: "Labor Day" },
    { date: "2027-10-11", name: "Columbus Day" },
    { date: "2027-11-11", name: "Veterans Day" },
    { date: "2027-11-25", name: "Thanksgiving" },
    { date: "2027-12-24", name: "Christmas" }
  ],
  AUS: [
    { date: "2027-01-01", name: "New Year" },
    { date: "2027-01-26", name: "Australia Day" },
    { date: "2027-03-26", name: "Good Friday" },
    { date: "2027-03-29", name: "Easter Monday" },
    { date: "2027-04-25", name: "Anzac Day" },
    { date: "2027-12-27", name: "Christmas (observed)" },
    { date: "2027-12-28", name: "Boxing Day (observed)" }
  ],
  CAN: [
    { date: "2027-01-01", name: "New Year" },
    { date: "2027-03-26", name: "Good Friday" },
    { date: "2027-05-24", name: "Victoria Day" },
    { date: "2027-07-01", name: "Canada Day" },
    { date: "2027-09-06", name: "Labour Day" },
    { date: "2027-09-30", name: "Truth and Reconciliation" },
    { date: "2027-10-11", name: "Thanksgiving" },
    { date: "2027-11-11", name: "Remembrance Day" },
    { date: "2027-12-25", name: "Christmas" },
    { date: "2027-12-26", name: "Boxing Day" }
  ]
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isWeekend(dateObj) {
  const day = dateObj.getDay();
  return day === 0 || day === 6;
}

function parseDateSafe(val) {
  if (!val) return null;
  const d = new Date(`${val}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function calculateLeaveDays({ startDate, endDate, holidayDatesSet, halfDay }) {
  const start = parseDateSafe(startDate);
  const end = parseDateSafe(endDate);
  if (!start || !end || end < start) return 0;

  if (halfDay && startDate === endDate) {
    const key = start.toISOString().slice(0, 10);
    return isWeekend(start) || holidayDatesSet.has(key) ? 0 : 0.5;
  }

  let total = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    const key = cursor.toISOString().slice(0, 10);
    if (!isWeekend(cursor) && !holidayDatesSet.has(key)) {
      total += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return halfDay && total >= 1 ? total - 0.5 : total;
}

function hasDateOverlap(startA, endA, startB, endB) {
  const a0 = parseDateSafe(startA);
  const a1 = parseDateSafe(endA);
  const b0 = parseDateSafe(startB);
  const b1 = parseDateSafe(endB);
  if (!a0 || !a1 || !b0 || !b1) return false;
  return a0 <= b1 && b0 <= a1;
}

function circularRingSvg(used, quota, color) {
  const safeQuota = Math.max(Number(quota || 0), 1);
  const remaining = Math.max(0, Number(quota || 0) - Number(used || 0));
  const pct = Math.min(100, Math.round((remaining / safeQuota) * 100));
  const radius = 28;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (pct / 100) * circumference;

  return `
    <div style="position:relative;width:72px;height:72px;flex-shrink:0;display:grid;place-items:center;">
      <svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true">
        <circle cx="36" cy="36" r="${radius}" fill="none" stroke="#e2e8f0" stroke-width="6.5" />
        <circle
          cx="36" cy="36" r="${radius}" fill="none"
          stroke="${color}" stroke-width="6.5" stroke-linecap="round"
          stroke-dasharray="${circumference.toFixed(2)}"
          stroke-dashoffset="${dashOffset.toFixed(2)}"
          transform="rotate(-90 36 36)"
        />
      </svg>
      <span style="position:absolute;font-size:12px;font-weight:700;color:#0f172a;">${pct}%</span>
    </div>
  `;
}

function statusBadge(status) {
  const s = (status || "pending").toLowerCase();
  if (s === "approved") {
    return `<span class="badge" style="background:#dcfce7;color:#166534;border:1px solid #86efac;">Approved</span>`;
  }
  if (s === "rejected") {
    return `<span class="badge" style="background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;">Rejected</span>`;
  }
  return `<span class="badge" style="background:#fef3c7;color:#92400e;border:1px solid #fcd34d;">Pending</span>`;
}

function timelineHtml(leave) {
  const status = (leave.status || "pending").toLowerCase();
  const managerDone = status === "approved" || status === "rejected";
  const finalLabel = status === "rejected" ? "Rejected" : status === "approved" ? "Approved" : "Final";
  const finalBg = status === "approved" ? "#dcfce7" : status === "rejected" ? "#fee2e2" : "#f1f5f9";
  const finalColor = status === "approved" ? "#166534" : status === "rejected" ? "#991b1b" : "#475569";

  return `
    <div style="display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:600;white-space:nowrap;">
      <span style="padding:3px 8px;border-radius:999px;background:#e0f2fe;color:#0369a1;">Applied</span>
      <span style="width:12px;height:2px;background:${managerDone ? "#0f766e" : "#cbd5e1"};"></span>
      <span style="padding:3px 8px;border-radius:999px;background:${managerDone ? "#ccfbf1" : "#f1f5f9"};color:${managerDone ? "#0f766e" : "#64748b"};">Review</span>
      <span style="width:12px;height:2px;background:${status === "approved" ? "#16a34a" : status === "rejected" ? "#dc2626" : "#cbd5e1"};"></span>
      <span style="padding:3px 8px;border-radius:999px;background:${finalBg};color:${finalColor};">${finalLabel}</span>
    </div>
  `;
}

function buildVpiChart(usedDays) {
  const bands = [
    { label: "0 - 3 days", factor: "100% VPI", note: "Full incentive eligibility", max: 3 },
    { label: "4 - 8 days", factor: "90% VPI", note: "Standard agency band", max: 8 },
    { label: "9 - 14 days", factor: "75% VPI", note: "Moderate impact band", max: 14 },
    { label: "15+ days", factor: "50% VPI", note: "Leadership review required", max: Infinity }
  ];
  const activeIdx = bands.findIndex((b) => usedDays <= b.max);
  return bands.map((b, i) => ({ ...b, active: i === activeIdx }));
}

export async function render({ container, actionsEl, user, profile }) {
  const role = profile.role || "employee";
  const isAdmin = role === "admin";
  const isManagement = role === "admin" || role === "management";

  let region = ["IND", "US", "AUS", "CAN"].includes((profile.country || "").toUpperCase())
    ? profile.country.toUpperCase()
    : "IND";
  let calendarMonth = "2027-01";

  actionsEl.innerHTML = `
    <select id="leaveRegionFilter" class="input-field input-sm" style="width:auto;" aria-label="Country Policy">
      <option value="IND" ${region === "IND" ? "selected" : ""}>India (IND)</option>
      <option value="US" ${region === "US" ? "selected" : ""}>United States (US)</option>
      <option value="AUS" ${region === "AUS" ? "selected" : ""}>Australia (AUS)</option>
      <option value="CAN" ${region === "CAN" ? "selected" : ""}>Canada (CAN)</option>
    </select>
    <input id="leaveCalMonth" type="month" class="input-field input-sm" style="width:auto;" value="${escapeHtml(calendarMonth)}" />
    <button type="button" id="openApplyLeaveBtn" class="btn-primary" style="white-space:nowrap;">+ Apply Leave</button>
  `;

  const loadView = async () => {
    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading Webnocks executive leave suite...</p></section>`;

    const leavesQuery = isManagement
      ? collection(db, "leaves")
      : query(collection(db, "leaves"), where("userId", "==", user.uid));

    const [leavesSnap, usersSnap, policiesSnap, holidaysSnap] = await Promise.all([
      getDocs(leavesQuery),
      isManagement ? getDocs(collection(db, "users")) : Promise.resolve({ docs: [] }),
      getDocs(collection(db, "leavePolicies")),
      getDocs(collection(db, "holidays2027"))
    ]);

    const userMap = new Map(
      usersSnap.docs.map((d) => [d.id, d.data().fullName || d.data().email || d.id])
    );

    const policyMap = new Map();
    Object.entries(DEFAULT_POLICIES).forEach(([k, v]) => policyMap.set(k, { ...v, quotas: { ...v.quotas } }));
    policiesSnap.docs.forEach((d) => {
      const data = d.data();
      const key = (data.region || d.id || "").toUpperCase();
      if (key) {
        const base = policyMap.get(key) || { country: key, state: "", quotas: {} };
        policyMap.set(key, {
          country: data.country || base.country,
          state: data.state ?? base.state,
          quotas: { ...base.quotas, ...(data.quotas || {}) }
        });
      }
    });

    const activePolicy = policyMap.get(region) || DEFAULT_POLICIES.IND;
    const quotas = activePolicy.quotas;

    const customHolidays = holidaysSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const regionCustomHolidays = customHolidays.filter((h) => (h.region || "").toUpperCase() === region);
    const deletedDates = new Set(
      regionCustomHolidays.filter((h) => h.deleted === true).map((h) => h.date)
    );

    const holidayByDate = new Map();
    (DEFAULT_HOLIDAYS_2027[region] || []).forEach((h) => {
      if (!deletedDates.has(h.date)) {
        holidayByDate.set(h.date, { id: `default_${region}_${h.date}`, date: h.date, name: h.name, isDefault: true });
      }
    });
    regionCustomHolidays
      .filter((h) => h.deleted !== true && h.date && h.name)
      .forEach((h) => {
        holidayByDate.set(h.date, { id: h.id, date: h.date, name: h.name, isDefault: false });
      });

    const holidays = Array.from(holidayByDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    const holidayDatesSet = new Set(holidays.map((h) => h.date));

    const allLeaves = leavesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const myLeaves = allLeaves.filter((l) => l.userId === user.uid);

    const usedByType = Object.fromEntries(LEAVE_TYPES.map((t) => [t.key, 0]));
    myLeaves.forEach((l) => {
      if (l.status === "approved" || l.status === "pending") {
        const t = (l.leaveType || "earned").toLowerCase();
        if (t in usedByType) usedByType[t] += Number(l.days || 0);
      }
    });

    const totalUsedForVpi = usedByType.casual + usedByType.sick + usedByType.earned;
    const vpiRows = buildVpiChart(totalUsedForVpi);
    const activeVpi = vpiRows.find((r) => r.active) || vpiRows[0];

    const todayIso = new Date().toISOString().slice(0, 10);
    const upcomingHoliday = holidays.find((h) => h.date >= todayIso) || holidays[0] || { name: "None", date: "-" };

    const absenceByDate = new Map();
    allLeaves
      .filter((l) => l.status === "approved" || l.status === "pending")
      .forEach((l) => {
        const s = parseDateSafe(l.startDate);
        const e = parseDateSafe(l.endDate);
        if (!s || !e) return;
        const cur = new Date(s);
        while (cur <= e) {
          const key = cur.toISOString().slice(0, 10);
          if (key.startsWith(calendarMonth)) {
            const list = absenceByDate.get(key) || [];
            list.push(userMap.get(l.userId) || (l.userId === user.uid ? "You" : "Teammate"));
            absenceByDate.set(key, list);
          }
          cur.setDate(cur.getDate() + 1);
        }
      });

    const [yStr, mStr] = calendarMonth.split("-");
    const year = Number(yStr);
    const monthIndex = Number(mStr) - 1;
    const firstWeekday = new Date(year, monthIndex, 1).getDay();
    const daysCount = new Date(year, monthIndex + 1, 0).getDate();

    const calCells = [];
    for (let i = 0; i < firstWeekday; i += 1) {
      calCells.push(`<div style="min-height:66px;border-radius:10px;background:#f8fafc;border:1px dashed #e2e8f0;"></div>`);
    }
    for (let d = 1; d <= daysCount; d += 1) {
      const key = `${yStr}-${mStr}-${String(d).padStart(2, "0")}`;
      const dt = new Date(year, monthIndex, d);
      const weekend = isWeekend(dt);
      const hol = holidayByDate.get(key);
      const absentees = absenceByDate.get(key) || [];

      const bg = hol ? "#fef2f2" : weekend ? "#f8fafc" : absentees.length ? "#f0fdfa" : "#ffffff";
      const border = hol ? "#fecaca" : absentees.length ? "#99f6e4" : "#e2e8f0";
      const tagText = hol ? "Holiday" : weekend ? "Off" : absentees.length ? `${absentees.length} away` : "";
      const tagColor = hol ? "#b91c1c" : weekend ? "#64748b" : "#0f766e";

      calCells.push(`
        <div title="${escapeHtml(hol?.name || (weekend ? "Sat/Sun Off" : absentees.join(", ")))}" style="min-height:66px;padding:8px;border-radius:10px;background:${bg};border:1px solid ${border};display:flex;flex-direction:column;justify-content:space-between;">
          <span style="font-size:12px;font-weight:700;color:#0f172a;">${d}</span>
          <span style="font-size:10px;font-weight:600;color:${tagColor};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(tagText)}</span>
        </div>
      `);
    }

    const topRings = [
      { key: "casual", label: "Casual Leave", color: "#0284c7" },
      { key: "sick", label: "Sick Leave", color: "#d97706" },
      { key: "earned", label: "Earned Leave", color: "#0f766e" }
    ];

    container.innerHTML = `
      <section style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;">
        ${topRings.map((r) => {
          const q = quotas[r.key] ?? 0;
          const rem = Math.max(0, q - (usedByType[r.key] ?? 0));
          return `
            <article class="glass-card" style="padding:18px;display:flex;align-items:center;gap:14px;border-left:4px solid ${r.color};">
              ${circularRingSvg(usedByType[r.key], q, r.color)}
              <div>
                <div class="stat-label">${r.label}</div>
                <div style="font-size:20px;font-weight:700;color:#0f172a;margin-top:2px;">${rem} <span style="font-size:13px;font-weight:500;color:#64748b;">/ ${q}d</span></div>
                <div class="stat-meta">${escapeHtml(activePolicy.country)} · ${escapeHtml(activePolicy.state || "Policy")}</div>
              </div>
            </article>
          `;
        }).join("")}

        <article class="glass-card" style="padding:18px;display:flex;flex-direction:column;justify-content:space-between;background:linear-gradient(135deg,#0f172a 0%,#134e4a 100%);color:#ffffff;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span style="font-size:11px;letter-spacing:0.06em;text-transform:uppercase;opacity:0.8;">2027 Holiday &amp; VPI</span>
            <span style="padding:3px 9px;border-radius:999px;background:rgba(255,255,255,0.16);font-size:11px;font-weight:600;">${escapeHtml(activeVpi.factor)}</span>
          </div>
          <div style="margin-top:10px;">
            <div style="font-size:16px;font-weight:700;">${escapeHtml(upcomingHoliday.name)}</div>
            <div style="font-size:12px;opacity:0.85;margin-top:2px;">${escapeHtml(upcomingHoliday.date)} · Sat–Sun Off</div>
          </div>
        </article>
      </section>

      <section class="glass-card p-24 mt-20">
        <div class="section-header">
          <div>
            <h3>Executive Leave Quotas (${escapeHtml(region)} — ${escapeHtml(activePolicy.state || "Standard")})</h3>
            <p class="muted-text small-text" style="margin-top:4px;">Remaining vs annual allocation across all 10 MNC categories</p>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:10px;margin-top:14px;">
          ${LEAVE_TYPES.map((t) => {
            const q = quotas[t.key] ?? 0;
            const u = usedByType[t.key] ?? 0;
            const rem = Math.max(0, q - u);
            const pct = q > 0 ? Math.min(100, Math.round((rem / q) * 100)) : 0;
            return `
              <div style="padding:12px 14px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;">
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;">
                  <span style="font-weight:600;color:#334155;">${escapeHtml(t.label)}</span>
                  <strong style="color:#0f172a;">${rem}/${q}</strong>
                </div>
                <div style="height:5px;border-radius:999px;background:#e2e8f0;margin-top:8px;overflow:hidden;">
                  <div style="width:${pct}%;height:100%;background:#0f766e;border-radius:999px;"></div>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </section>

      <section class="glass-card p-24 mt-20">
        <div class="section-header">
          <div>
            <h3>Leave Requests &amp; Approval Timeline</h3>
            <p class="muted-text small-text" style="margin-top:4px;">Self-approval blocked · Rejection requires documented reason</p>
          </div>
        </div>
        <div class="table-wrap mt-12">
          <table class="data-table">
            <thead>
              <tr>
                ${isManagement ? "<th>Employee</th>" : ""}
                <th>Type</th>
                <th>Dates</th>
                <th>Days</th>
                <th>Timeline</th>
                <th>Status</th>
                <th>Reason / Attachment</th>
                ${isManagement ? "<th>Actions</th>" : ""}
              </tr>
            </thead>
            <tbody>
              ${
                allLeaves.length === 0
                  ? `<tr><td colspan="${isManagement ? 8 : 6}" class="muted-text">No leave requests found. Click "+ Apply Leave" to submit one.</td></tr>`
                  : allLeaves.map((l) => {
                      const isSelf = l.userId === user.uid;
                      const canAct = isManagement && !isSelf && (l.status || "pending") === "pending";
                      return `
                        <tr data-leave-id="${escapeHtml(l.id)}">
                          ${isManagement ? `<td><strong>${escapeHtml(userMap.get(l.userId) || l.userId)}</strong></td>` : ""}
                          <td>${escapeHtml((l.leaveType || "earned").toUpperCase())}${l.halfDay ? " (Half)" : ""}</td>
                          <td>${escapeHtml(`${l.startDate || ""} → ${l.endDate || ""}`)}</td>
                          <td><strong>${escapeHtml(l.days ?? 0)}</strong></td>
                          <td>${timelineHtml(l)}</td>
                          <td>${statusBadge(l.status)}</td>
                          <td>
                            <div>${escapeHtml(l.reason || "-")}</div>
                            ${l.rejectReason ? `<div class="text-danger small-text">Reject reason: ${escapeHtml(l.rejectReason)}</div>` : ""}
                            ${l.attachmentName ? `<div class="muted-text small-text">📎 ${escapeHtml(l.attachmentName)}</div>` : ""}
                          </td>
                          ${
                            isManagement
                              ? `
                                <td class="action-cell">
                                  ${
                                    canAct
                                      ? `
                                        <button type="button" class="btn-primary btn-sm" data-action="approved">Approve</button>
                                        <button type="button" class="btn-ghost btn-sm" data-action="rejected">Reject</button>
                                      `
                                      : `<span class="muted-text small-text">${isSelf ? "Own request" : "Finalized"}</span>`
                                  }
                                </td>
                              `
                              : ""
                          }
                        </tr>
                      `;
                    }).join("")
              }
            </tbody>
          </table>
        </div>
      </section>

      <section class="two-col-grid mt-20">
        <div class="glass-card p-24">
          <div class="section-header">
            <h3>Team Leave Calendar</h3>
            <span class="badge" style="background:#f1f5f9;color:#0f172a;">${escapeHtml(calendarMonth)} · ${escapeHtml(region)}</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:8px;margin-top:14px;text-align:center;font-size:11px;font-weight:700;color:#64748b;">
            <span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:8px;margin-top:8px;">${calCells.join("")}</div>
        </div>

        <div class="glass-card p-24">
          <div class="section-header">
            <h3>2027 Holiday Calendar</h3>
            <span class="muted-text small-text">${escapeHtml(region)} · ${holidays.length} holidays</span>
          </div>
          <ul style="list-style:none;padding:0;margin:12px 0 0;display:flex;flex-direction:column;gap:8px;max-height:320px;overflow:auto;">
            ${holidays.map((h) => `
              <li data-holiday-date="${escapeHtml(h.date)}" data-holiday-name="${escapeHtml(h.name)}" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;">
                <div style="min-width:0;">
                  <div style="font-size:13px;font-weight:600;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(h.name)}</div>
                  <div style="font-size:11px;color:#64748b;">${escapeHtml(h.date)}</div>
                </div>
                ${
                  isAdmin
                    ? `<div class="action-cell" style="flex-shrink:0;">
                        <button type="button" class="btn-ghost btn-sm" data-hol-edit>Edit</button>
                        <button type="button" class="btn-ghost btn-sm" data-hol-del>Delete</button>
                      </div>`
                    : ""
                }
              </li>
            `).join("")}
          </ul>

          ${
            isAdmin
              ? `
                <form id="addHolidayForm" class="inline-form mt-16">
                  <input name="date" type="date" class="input-field" min="2027-01-01" max="2027-12-31" required />
                  <input name="name" class="input-field" placeholder="2027 Holiday Name" required />
                  <button type="submit" class="btn-primary btn-sm">Add Holiday</button>
                </form>
              `
              : ""
          }

          <h3 class="mt-20">VPI Leave Impact Chart</h3>
          <div class="table-wrap mt-12">
            <table class="data-table">
              <thead><tr><th>Band</th><th>VPI</th><th>Status</th></tr></thead>
              <tbody>
                ${vpiRows.map((r) => `
                  <tr style="${r.active ? "background:#f0fdfa;" : ""}">
                    <td>${escapeHtml(r.label)}</td>
                    <td><strong>${escapeHtml(r.factor)}</strong></td>
                    <td>${r.active ? statusBadge("approved") : `<span class="muted-text">-</span>`}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      ${
        isAdmin
          ? `
            <section class="glass-card p-24 mt-20">
              <h3>Admin Leave Policy Editor (${escapeHtml(region)})</h3>
              <form id="policyEditorForm" class="lead-form-grid mt-12">
                <input name="country" class="input-field" value="${escapeHtml(activePolicy.country)}" placeholder="Country" required />
                <input name="state" class="input-field" value="${escapeHtml(activePolicy.state)}" placeholder="State / Federal" required />
                ${LEAVE_TYPES.map((t) => `
                  <label class="small-text">${t.label}
                    <input name="quota_${t.key}" type="number" min="0" max="365" class="input-field" value="${escapeHtml(quotas[t.key] ?? 0)}" required />
                  </label>
                `).join("")}
                <button type="submit" class="btn-primary">Save Policy Counts</button>
              </form>
              <div id="policyFeedback" class="mt-12 muted-text"></div>
            </section>
          `
          : ""
      }

      <div id="leaveDrawerBackdrop" class="drawer-backdrop hidden"></div>
      <aside id="leaveDrawer" class="drawer-panel hidden" aria-label="Apply Leave">
        <div class="drawer-header">
          <h3>Apply Leave</h3>
          <button type="button" id="closeLeaveDrawerBtn" class="icon-btn">✕</button>
        </div>
        <form id="leaveDrawerForm" class="drawer-form">
          <label>Leave Type
            <select name="leaveType" class="input-field">
              ${LEAVE_TYPES.map((t) => `<option value="${t.key}">${t.label}</option>`).join("")}
            </select>
          </label>
          <label>Country / Holiday Calendar
            <select name="region" class="input-field">
              <option value="IND" ${region === "IND" ? "selected" : ""}>India (IND)</option>
              <option value="US" ${region === "US" ? "selected" : ""}>United States (US)</option>
              <option value="AUS" ${region === "AUS" ? "selected" : ""}>Australia (AUS)</option>
              <option value="CAN" ${region === "CAN" ? "selected" : ""}>Canada (CAN)</option>
            </select>
          </label>
          <label>From Date
            <input name="startDate" type="date" class="input-field" required />
          </label>
          <label>To Date
            <input name="endDate" type="date" class="input-field" required />
          </label>
          <label class="checkbox-row">
            <input name="halfDay" type="checkbox" />
            <span>Half Day Leave</span>
          </label>
          <label>Reason
            <textarea name="reason" rows="3" class="input-field" required placeholder="Brief reason..."></textarea>
          </label>
          <label>Attachment (optional)
            <input name="attachment" type="file" class="input-field" accept=".pdf,.png,.jpg,.jpeg" />
          </label>
          <div id="drawerCalcSummary" class="drawer-summary">Calculated days: 0</div>
          <div id="drawerError" class="text-danger small-text"></div>
          <button type="submit" class="btn-primary w-full">Submit Leave Request</button>
        </form>
      </aside>
    `;

    const backdrop = document.getElementById("leaveDrawerBackdrop");
    const drawer = document.getElementById("leaveDrawer");
    const form = document.getElementById("leaveDrawerForm");
    const summaryEl = document.getElementById("drawerCalcSummary");
    const errEl = document.getElementById("drawerError");

    const openDrawer = () => {
      backdrop?.classList.remove("hidden");
      drawer?.classList.remove("hidden");
    };
    const closeDrawer = () => {
      backdrop?.classList.add("hidden");
      drawer?.classList.add("hidden");
      errEl.textContent = "";
    };

    document.getElementById("openApplyLeaveBtn")?.addEventListener("click", openDrawer, { once: true });
    document.getElementById("closeLeaveDrawerBtn")?.addEventListener("click", closeDrawer);
    backdrop?.addEventListener("click", closeDrawer);

    const refreshCalc = () => {
      const startDate = form?.startDate?.value;
      const endDate = form?.endDate?.value;
      const reg = form?.region?.value || region;
      const halfDay = Boolean(form?.halfDay?.checked);
      const days = calculateLeaveDays({ startDate, endDate, holidayDatesSet, halfDay });
      summaryEl.textContent = `Calculated deductible days (Sat-Sun & ${reg} 2027 holidays excluded): ${days}`;
      return days;
    };

    ["leaveType", "region", "startDate", "endDate", "halfDay"].forEach((name) => {
      form?.[name]?.addEventListener("change", refreshCalc);
    });

    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      errEl.textContent = "";

      const data = new FormData(form);
      const leaveType = String(data.get("leaveType") || "casual");
      const reg = String(data.get("region") || region);
      const startDate = String(data.get("startDate") || "");
      const endDate = String(data.get("endDate") || "");
      const halfDay = Boolean(form.halfDay.checked);
      const reason = String(data.get("reason") || "").trim();
      const file = form.attachment?.files?.[0];
      const days = calculateLeaveDays({ startDate, endDate, holidayDatesSet, halfDay });

      if (days <= 0) {
        errEl.textContent = "Invalid dates or selected dates fall only on Sat/Sun or holidays.";
        return;
      }

      const quota = Number(quotas[leaveType] ?? 0);
      const remaining = Math.max(0, quota - (usedByType[leaveType] ?? 0));
      if (days > remaining) {
        errEl.textContent = `Insufficient ${leaveType} leave balance (${remaining} days remaining).`;
        return;
      }

      const overlaps = myLeaves.some(
        (existing) =>
          (existing.status === "pending" || existing.status === "approved") &&
          hasDateOverlap(startDate, endDate, existing.startDate, existing.endDate)
      );
      if (overlaps) {
        errEl.textContent = "Overlapping leave request detected for these dates.";
        return;
      }

      const ref = await addDoc(collection(db, "leaves"), {
        userId: user.uid,
        leaveType,
        region: reg,
        startDate,
        endDate,
        halfDay,
        days,
        reason,
        attachmentName: file ? file.name : null,
        status: "pending",
        timeline: { appliedAt: new Date().toISOString(), managerReviewedAt: null },
        createdAt: serverTimestamp()
      });

      await logActivity(user.uid, "leave.apply", "leave", ref.id, { leaveType, days, region: reg });
      form.reset();
      closeDrawer();
      await loadView();
    });

    container.querySelectorAll("[data-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const leaveId = btn.closest("tr")?.dataset.leaveId;
        const target = allLeaves.find((l) => l.id === leaveId);
        if (!target || !isManagement) return;

        if (target.userId === user.uid) {
          alert("You cannot approve or reject your own leave request.");
          return;
        }

        const nextStatus = btn.dataset.action;
        let rejectReason = null;

        if (nextStatus === "rejected") {
          rejectReason = (window.prompt("Reason for rejecting this leave request (required):") || "").trim();
          if (!rejectReason) {
            alert("Rejection reason is required.");
            return;
          }
        }

        const hasApprovedOverlap = allLeaves.some(
          (other) =>
            other.id !== target.id &&
            other.userId === target.userId &&
            other.status === "approved" &&
            hasDateOverlap(target.startDate, target.endDate, other.startDate, other.endDate)
        );
        if (nextStatus === "approved" && hasApprovedOverlap) {
          const ok = window.confirm("Warning: Overlapping approved leave exists for this employee. Approve anyway?");
          if (!ok) return;
        }

        await updateDoc(doc(db, "leaves", leaveId), {
          status: nextStatus,
          rejectReason,
          reviewedBy: user.uid,
          updatedAt: serverTimestamp()
        });

        await logActivity(user.uid, `leave.${nextStatus}`, "leave", leaveId, { rejectReason });
        await loadView();
      });
    });

    document.getElementById("addHolidayForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!isAdmin) return;
      const fd = new FormData(e.target);
      const date = String(fd.get("date") || "");
      const name = String(fd.get("name") || "").trim();
      const docId = `${region}_${date}`;
      await setDoc(doc(db, "holidays2027", docId), {
        region,
        date,
        name,
        deleted: false,
        updatedBy: user.uid,
        updatedAt: serverTimestamp()
      });
      await logActivity(user.uid, "holiday.add", "holiday", docId, { region, date, name });
      await loadView();
    });

    container.querySelectorAll("[data-hol-edit]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isAdmin) return;
        const li = btn.closest("li");
        const date = li?.dataset.holidayDate;
        const currentName = li?.dataset.holidayName || "";
        const nextName = (window.prompt("Update holiday name:", currentName) || "").trim();
        if (!date || !nextName) return;
        const docId = `${region}_${date}`;
        await setDoc(doc(db, "holidays2027", docId), {
          region,
          date,
          name: nextName,
          deleted: false,
          updatedBy: user.uid,
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "holiday.edit", "holiday", docId, { region, date, nextName });
        await loadView();
      });
    });

    container.querySelectorAll("[data-hol-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isAdmin) return;
        const li = btn.closest("li");
        const date = li?.dataset.holidayDate;
        if (!date) return;
        const docId = `${region}_${date}`;
        const existingCustom = customHolidays.find((h) => h.id === docId);
        if (existingCustom && !existingCustom.isDefault) {
          await deleteDoc(doc(db, "holidays2027", docId));
        } else {
          await setDoc(doc(db, "holidays2027", docId), {
            region,
            date,
            deleted: true,
            updatedBy: user.uid,
            updatedAt: serverTimestamp()
          });
        }
        await logActivity(user.uid, "holiday.delete", "holiday", docId, { region, date });
        await loadView();
      });
    });

    document.getElementById("policyEditorForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!isAdmin) return;
      const fd = new FormData(e.target);
      const nextQuotas = {};
      LEAVE_TYPES.forEach((t) => {
        nextQuotas[t.key] = Math.max(0, Number(fd.get(`quota_${t.key}`) || 0));
      });
      await setDoc(doc(db, "leavePolicies", region), {
        region,
        country: String(fd.get("country") || region).trim(),
        state: String(fd.get("state") || "").trim(),
        quotas: nextQuotas,
        updatedBy: user.uid,
        updatedAt: serverTimestamp()
      });
      await logActivity(user.uid, "leave_policy.update", "leavePolicy", region);
      document.getElementById("policyFeedback").textContent = `Saved ${region} leave policy counts.`;
      await loadView();
    });

    document.getElementById("leaveRegionFilter")?.addEventListener("change", (e) => {
      region = e.target.value;
      loadView();
    }, { once: true });

    document.getElementById("leaveCalMonth")?.addEventListener("change", (e) => {
      calendarMonth = e.target.value || "2027-01";
      loadView();
    }, { once: true });
  };

  await loadView();
}
