// Employee & Admin Profile module with password reset, work details, and session controls
import { auth, db } from "./firebase-config.js";
import { logActivity } from "./auth.js";
import {
  doc,
  getDoc,
  updateDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  sendPasswordResetEmail,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function maskTail(value, visible = 4) {
  const str = String(value || "").trim();
  if (!str) return "Not set";
  if (str.length <= visible) return str;
  return `${"•".repeat(Math.min(6, str.length - visible))}${str.slice(-visible)}`;
}

export async function render({ container, actionsEl, user, profile, navigateTo }) {
  const role = String(profile?.role || "employee").toLowerCase();
  const status = String(profile?.status || "active").toLowerCase();

  actionsEl.innerHTML = `
    <button type="button" id="profResetPwBtn" class="btn-ghost" style="white-space:nowrap;">Forgot / Reset Password</button>
    <button type="button" id="profSignOutBtn" class="btn-primary" style="background:#dc2626;border-color:#dc2626;white-space:nowrap;">Sign Out</button>
  `;

  container.innerHTML = `
    <section class="glass-card p-24">
      <p class="muted-text">Loading profile...</p>
    </section>
  `;

  let freshProfile = { ...(profile || {}) };
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (snap.exists()) {
      freshProfile = { ...freshProfile, ...snap.data() };
    }
  } catch {
    // Keep passed profile if read is temporarily restricted
  }

  const fullName = freshProfile.fullName || user.displayName || "";
  const email = freshProfile.email || user.email || "";
  const phone = freshProfile.phone || "";
  const department = freshProfile.department || "";
  const designation = freshProfile.designation || "";
  const workMode = freshProfile.workMode || "Office";
  const currency = freshProfile.currency || "INR";
  const joiningDate = freshProfile.joiningDate || "";
  const bankRef = freshProfile.bankRef || "";
  const panNumber = freshProfile.panNumber || "";
  const pfNumber = freshProfile.pfNumber || "";

  container.innerHTML = `
    <div id="profNotice" style="display:none;padding:12px 16px;border-radius:12px;border:1px solid #99f6e4;font-size:13px;font-weight:600;margin-bottom:16px;"></div>

    <section class="glass-card p-24">
      <div class="section-header">
        <div style="display:flex;align-items:center;gap:14px;">
          <div style="width:52px;height:52px;border-radius:14px;background:#0f766e;color:#fff;display:grid;place-items:center;font-size:20px;font-weight:700;">
            ${escapeHtml((fullName || email || "U").slice(0, 1).toUpperCase())}
          </div>
          <div>
            <h3 style="margin:0;">${escapeHtml(fullName || "Member Profile")}</h3>
            <div class="muted-text small-text">${escapeHtml(email)} · UID: <code>${escapeHtml(user.uid)}</code></div>
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <span class="badge status-${escapeHtml(status)}">${escapeHtml(status.toUpperCase())}</span>
          <span class="badge" style="background:#f1f5f9;color:#0f172a;border:1px solid #cbd5e1;">${escapeHtml(role.toUpperCase())}</span>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin-top:18px;">
        <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
          <div class="muted-text" style="font-size:12px;">Bank Ref (Masked)</div>
          <div style="font-weight:700;margin-top:4px;">${escapeHtml(maskTail(bankRef))}</div>
        </div>
        <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
          <div class="muted-text" style="font-size:12px;">PAN (Masked)</div>
          <div style="font-weight:700;margin-top:4px;">${escapeHtml(maskTail(panNumber))}</div>
        </div>
        <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
          <div class="muted-text" style="font-size:12px;">PF Account (Masked)</div>
          <div style="font-weight:700;margin-top:4px;">${escapeHtml(maskTail(pfNumber))}</div>
        </div>
        <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
          <div class="muted-text" style="font-size:12px;">Preferred Currency</div>
          <div style="font-weight:700;margin-top:4px;">${escapeHtml(currency)} · ${escapeHtml(workMode)}</div>
        </div>
      </div>
    </section>

    <section class="glass-card p-24 mt-20">
      <h3>Edit Personal &amp; Work Details</h3>
      <form id="profileForm" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin-top:14px;">
        <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
          Full Name
          <input name="fullName" class="input-field" value="${escapeHtml(fullName)}" required />
        </label>
        <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
          Phone Number
          <input name="phone" class="input-field" value="${escapeHtml(phone)}" placeholder="+91 ..." />
        </label>
        <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
          Department
          <input name="department" class="input-field" value="${escapeHtml(department)}" placeholder="Sales / Operations / Tech" />
        </label>
        <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
          Designation
          <input name="designation" class="input-field" value="${escapeHtml(designation)}" placeholder="Executive / Manager" />
        </label>
        <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
          Work Mode
          <select name="workMode" class="input-field">
            <option value="Office" ${workMode === "Office" ? "selected" : ""}>Office</option>
            <option value="WFH" ${workMode === "WFH" ? "selected" : ""}>WFH</option>
            <option value="Hybrid" ${workMode === "Hybrid" ? "selected" : ""}>Hybrid</option>
          </select>
        </label>
        <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
          Currency
          <select name="currency" class="input-field">
            <option value="INR" ${currency === "INR" ? "selected" : ""}>INR (₹)</option>
            <option value="USD" ${currency === "USD" ? "selected" : ""}>USD ($)</option>
            <option value="AUD" ${currency === "AUD" ? "selected" : ""}>AUD (A$)</option>
            <option value="CAD" ${currency === "CAD" ? "selected" : ""}>CAD (C$)</option>
          </select>
        </label>
        <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
          Joining Date
          <input name="joiningDate" type="date" class="input-field" value="${escapeHtml(joiningDate)}" />
        </label>
        <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
          Bank / IFSC Ref
          <input name="bankRef" class="input-field" value="${escapeHtml(bankRef)}" placeholder="Optional" />
        </label>
        <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
          PAN Number
          <input name="panNumber" class="input-field" value="${escapeHtml(panNumber)}" placeholder="Optional" />
        </label>
        <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
          PF Account Number
          <input name="pfNumber" class="input-field" value="${escapeHtml(pfNumber)}" placeholder="Optional" />
        </label>

        <div style="grid-column:1 / -1;display:flex;gap:10px;flex-wrap:wrap;margin-top:4px;">
          <button type="submit" class="btn-primary">Save Profile</button>
          <button type="button" id="profSendResetInlineBtn" class="btn-ghost">Send Password Reset Email</button>
        </div>
      </form>
    </section>

    <section class="glass-card p-24 mt-20">
      <h3>Quick Navigation</h3>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;">
        <button type="button" class="btn-ghost" data-prof-nav="dashboard">Dashboard</button>
        <button type="button" class="btn-ghost" data-prof-nav="attendance">Attendance</button>
        <button type="button" class="btn-ghost" data-prof-nav="leaves">Leaves</button>
        <button type="button" class="btn-ghost" data-prof-nav="salary">Salary &amp; Payslips</button>
      </div>
    </section>
  `;

  const showNotice = (msg, isError = false) => {
    const el = document.getElementById("profNotice");
    if (!el) return;
    el.textContent = msg;
    el.style.display = "block";
    el.style.color = isError ? "#991b1b" : "#0f766e";
    el.style.background = isError ? "#fef2f2" : "#f0fdfa";
    el.style.borderColor = isError ? "#fca5a5" : "#99f6e4";
  };

  const triggerReset = async () => {
    if (!email) {
      showNotice("No email found for password reset.", true);
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      await logActivity(user.uid, "auth.password_reset_sent", "user", user.uid, { email });
      showNotice(`Password reset link sent to ${email}.`);
    } catch (err) {
      showNotice(err?.message || "Failed to send password reset email.", true);
    }
  };

  document.getElementById("profResetPwBtn")?.addEventListener("click", triggerReset);
  document.getElementById("profSendResetInlineBtn")?.addEventListener("click", triggerReset);

  document.getElementById("profSignOutBtn")?.addEventListener("click", async () => {
    try {
      await signOut(auth);
      window.location.reload();
    } catch (err) {
      showNotice(err?.message || "Sign out failed.", true);
    }
  });

  document.getElementById("profileForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = {
      fullName: String(fd.get("fullName") || "").trim(),
      phone: String(fd.get("phone") || "").trim(),
      department: String(fd.get("department") || "").trim(),
      designation: String(fd.get("designation") || "").trim(),
      workMode: String(fd.get("workMode") || "Office"),
      currency: String(fd.get("currency") || "INR"),
      joiningDate: String(fd.get("joiningDate") || ""),
      bankRef: String(fd.get("bankRef") || "").trim(),
      panNumber: String(fd.get("panNumber") || "").trim(),
      pfNumber: String(fd.get("pfNumber") || "").trim(),
      updatedAt: serverTimestamp()
    };

    try {
      await updateDoc(doc(db, "users", user.uid), payload);
      await logActivity(user.uid, "profile.update", "user", user.uid);
      showNotice("Profile updated successfully.");
    } catch (err) {
      showNotice(err?.message || "Could not update profile.", true);
    }
  });

  container.querySelectorAll("[data-prof-nav]").forEach((btn) => {
    btn.addEventListener("click", () => navigateTo?.(btn.dataset.profNav));
  });
}
