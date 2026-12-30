// Employee & Admin Profile module with photo URL/upload, live shell sync, emergency contact, skills, docs & password reset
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

function isSafePhotoSrc(src) {
  const clean = String(src || "").trim();
  return (
    clean.startsWith("https://") ||
    clean.startsWith("http://") ||
    clean.startsWith("data:image/jpeg;base64,") ||
    clean.startsWith("data:image/png;base64,") ||
    clean.startsWith("data:image/webp;base64,")
  );
}

function detectBrowserName(userAgent = "") {
  const ua = String(userAgent || "");
  if (!ua) return "Unknown";
  if (ua.includes("Edg/")) return "Edge";
  if (ua.includes("OPR/") || ua.includes("Opera")) return "Opera";
  if (ua.includes("Chrome/")) return "Chrome";
  if (ua.includes("Firefox/")) return "Firefox";
  if (ua.includes("Safari/") && !ua.includes("Chrome/")) return "Safari";
  return "Browser";
}

function formatDateTimeSafe(value) {
  if (!value) return "-";
  const dt = typeof value?.toDate === "function" ? value.toDate() : new Date(value);
  if (Number.isNaN(dt.getTime())) return "-";
  return dt.toLocaleString("en-US", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

async function fileToCompressedDataUrl(file, maxSize = 240, quality = 0.82) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Invalid image file."));
    el.src = dataUrl;
  });

  const scale = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

function renderAvatarHtml(photoUrl, fallbackText, sizePx = 56) {
  const initial = escapeHtml((fallbackText || "U").slice(0, 1).toUpperCase());
  if (isSafePhotoSrc(photoUrl)) {
    return `
      <img
        src="${escapeHtml(photoUrl)}"
        alt="Profile photo"
        style="width:${sizePx}px;height:${sizePx}px;border-radius:16px;object-fit:cover;border:1px solid #cbd5e1;flex-shrink:0;"
      />
    `;
  }
  return `
    <div style="width:${sizePx}px;height:${sizePx}px;border-radius:16px;background:#0f766e;color:#fff;display:grid;place-items:center;font-size:${Math.round(sizePx * 0.36)}px;font-weight:700;flex-shrink:0;">
      ${initial}
    </div>
  `;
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

  let fullName = freshProfile.fullName || user.displayName || "";
  const email = freshProfile.email || user.email || "";
  let phone = freshProfile.phone || "";
  let department = freshProfile.department || "";
  let designation = freshProfile.designation || "";
  let workMode = freshProfile.workMode || "Office";
  let currency = freshProfile.currency || "INR";
  let joiningDate = freshProfile.joiningDate || "";
  let bankRef = freshProfile.bankRef || "";
  let panNumber = freshProfile.panNumber || "";
  let pfNumber = freshProfile.pfNumber || "";
  let photoUrl = freshProfile.photoURL || freshProfile.photoUrl || user.photoURL || "";

  let emergencyName = freshProfile.emergencyContact?.name || "";
  let emergencyRelation = freshProfile.emergencyContact?.relation || "";
  let emergencyPhone = freshProfile.emergencyContact?.phone || "";

  let skillsText = Array.isArray(freshProfile.skills)
    ? freshProfile.skills.join(", ")
    : String(freshProfile.skills || "");
  let languagesText = Array.isArray(freshProfile.languages)
    ? freshProfile.languages.join(", ")
    : String(freshProfile.languages || "");

  let docOffer = freshProfile.documents?.offerLetter || "Pending";
  let docAgreement = freshProfile.documents?.agreement || "Pending";
  let docBank = freshProfile.documents?.bankDetails || "Pending";

  const sessionMeta = freshProfile.lastSessionMeta || {};
  const browserName = detectBrowserName(sessionMeta.userAgent);
  const lastUpdatedText = formatDateTimeSafe(freshProfile.updatedAt);
  const lastLoginText = formatDateTimeSafe(freshProfile.lastLoginAt);

  const draw = () => {
    const skillChips = skillsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    container.innerHTML = `
      <div id="profNotice" style="display:none;padding:12px 16px;border-radius:12px;border:1px solid #99f6e4;font-size:13px;font-weight:600;margin-bottom:16px;"></div>

      <section class="glass-card p-24">
        <div class="section-header">
          <div style="display:flex;align-items:center;gap:14px;">
            <div id="profAvatarBox">${renderAvatarHtml(photoUrl, fullName || email, 56)}</div>
            <div>
              <h3 id="profHeadingName" style="margin:0;">${escapeHtml(fullName || "Member Profile")}</h3>
              <div class="muted-text small-text">
                ${escapeHtml(email)} · ${user.emailVerified ? "Verified" : "Unverified"} · UID: <code>${escapeHtml(user.uid)}</code>
              </div>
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
            <div class="muted-text" style="font-size:12px;">Department &amp; Mode</div>
            <div style="font-weight:700;margin-top:4px;">${escapeHtml(department || "General")} · ${escapeHtml(workMode)}</div>
          </div>
        </div>

        ${
          skillChips.length
            ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;">
                ${skillChips.map((s) => `<span class="badge" style="background:#f0fdfa;color:#0f766e;border:1px solid #99f6e4;">${escapeHtml(s)}</span>`).join("")}
               </div>`
            : ""
        }
      </section>

      <section class="glass-card p-24 mt-20">
        <h3>Profile Photo, Personal, Work &amp; Compliance Details</h3>
        <form id="profileForm" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin-top:14px;">
          <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
            Upload Photo (JPG / PNG / WebP)
            <input id="profPhotoFile" type="file" accept="image/jpeg,image/png,image/webp" class="input-field" />
          </label>
          <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
            Photo URL (Optional)
            <input name="photoUrl" class="input-field" value="${escapeHtml(photoUrl.startsWith("data:") ? "" : photoUrl)}" placeholder="https://..." />
          </label>
          <div style="display:flex;align-items:flex-end;">
            <button type="button" id="profRemovePhotoBtn" class="btn-ghost">Remove Photo</button>
          </div>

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
            <input name="department" class="input-field" value="${escapeHtml(department)}" placeholder="Administration / Operations / Sales" />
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

          <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
            Emergency Contact Name
            <input name="emergencyName" class="input-field" value="${escapeHtml(emergencyName)}" placeholder="Parent / Spouse" />
          </label>
          <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
            Emergency Relation
            <input name="emergencyRelation" class="input-field" value="${escapeHtml(emergencyRelation)}" placeholder="Father / Spouse" />
          </label>
          <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
            Emergency Phone
            <input name="emergencyPhone" class="input-field" value="${escapeHtml(emergencyPhone)}" placeholder="+91 ..." />
          </label>

          <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
            Skills (comma separated)
            <input name="skills" class="input-field" value="${escapeHtml(skillsText)}" placeholder="CRM, Sales, React, Excel" />
          </label>
          <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
            Languages
            <input name="languages" class="input-field" value="${escapeHtml(languagesText)}" placeholder="Hindi, English" />
          </label>

          <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
            Offer Letter Status
            <select name="docOffer" class="input-field">
              <option value="Pending" ${docOffer === "Pending" ? "selected" : ""}>Pending</option>
              <option value="Uploaded" ${docOffer === "Uploaded" ? "selected" : ""}>Uploaded</option>
              <option value="Verified" ${docOffer === "Verified" ? "selected" : ""}>Verified</option>
            </select>
          </label>
          <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
            Agreement Status
            <select name="docAgreement" class="input-field">
              <option value="Pending" ${docAgreement === "Pending" ? "selected" : ""}>Pending</option>
              <option value="Uploaded" ${docAgreement === "Uploaded" ? "selected" : ""}>Uploaded</option>
              <option value="Verified" ${docAgreement === "Verified" ? "selected" : ""}>Verified</option>
            </select>
          </label>
          <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:600;color:#334155;">
            Bank Details Status
            <select name="docBank" class="input-field">
              <option value="Pending" ${docBank === "Pending" ? "selected" : ""}>Pending</option>
              <option value="Uploaded" ${docBank === "Uploaded" ? "selected" : ""}>Uploaded</option>
              <option value="Verified" ${docBank === "Verified" ? "selected" : ""}>Verified</option>
            </select>
          </label>

          <div style="grid-column:1 / -1;display:flex;gap:10px;flex-wrap:wrap;margin-top:4px;">
            <button type="submit" class="btn-primary">Save Profile</button>
            <button type="button" id="profSendResetInlineBtn" class="btn-ghost">Send Password Reset Email</button>
          </div>
        </form>
      </section>

      <section class="glass-card p-24 mt-20">
        <h3>Session &amp; Security Meta</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin-top:12px;">
          <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
            <div class="muted-text" style="font-size:12px;">Last Login</div>
            <div style="font-weight:700;margin-top:4px;">${escapeHtml(lastLoginText)}</div>
          </div>
          <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
            <div class="muted-text" style="font-size:12px;">Last Profile Update</div>
            <div style="font-weight:700;margin-top:4px;">${escapeHtml(lastUpdatedText)}</div>
          </div>
          <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
            <div class="muted-text" style="font-size:12px;">Device &amp; Browser</div>
            <div style="font-weight:700;margin-top:4px;">${escapeHtml(sessionMeta.platform || navigator.platform || "Unknown")} · ${escapeHtml(browserName)}</div>
          </div>
          <div style="padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
            <div class="muted-text" style="font-size:12px;">Screen &amp; Locale</div>
            <div style="font-weight:700;margin-top:4px;">${escapeHtml(sessionMeta.screen || "-")} · ${escapeHtml(sessionMeta.language || navigator.language || "en")}</div>
          </div>
        </div>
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

    document.getElementById("profPhotoFile")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        photoUrl = await fileToCompressedDataUrl(file);
        document.getElementById("profAvatarBox").innerHTML = renderAvatarHtml(photoUrl, fullName || email, 56);
        showNotice("Photo preview ready. Click Save Profile to store.");
      } catch (err) {
        showNotice(err?.message || "Could not process image.", true);
      }
    });

    document.getElementById("profRemovePhotoBtn")?.addEventListener("click", () => {
      photoUrl = "";
      const form = document.getElementById("profileForm");
      if (form?.photoUrl) form.photoUrl.value = "";
      document.getElementById("profAvatarBox").innerHTML = renderAvatarHtml("", fullName || email, 56);
      showNotice("Photo removed. Click Save Profile to confirm.");
    });

    document.getElementById("profileForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const typedUrl = String(fd.get("photoUrl") || "").trim();
      const nextPhoto = typedUrl ? typedUrl : photoUrl;

      const parsedSkills = String(fd.get("skills") || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedLanguages = String(fd.get("languages") || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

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
        photoURL: isSafePhotoSrc(nextPhoto) ? nextPhoto : "",
        emergencyContact: {
          name: String(fd.get("emergencyName") || "").trim(),
          relation: String(fd.get("emergencyRelation") || "").trim(),
          phone: String(fd.get("emergencyPhone") || "").trim()
        },
        skills: parsedSkills,
        languages: parsedLanguages,
        documents: {
          offerLetter: String(fd.get("docOffer") || "Pending"),
          agreement: String(fd.get("docAgreement") || "Pending"),
          bankDetails: String(fd.get("docBank") || "Pending")
        },
        updatedAt: serverTimestamp()
      };

      try {
        await updateDoc(doc(db, "users", user.uid), payload);
        await logActivity(user.uid, "profile.update", "user", user.uid);

        fullName = payload.fullName;
        phone = payload.phone;
        department = payload.department;
        designation = payload.designation;
        workMode = payload.workMode;
        currency = payload.currency;
        joiningDate = payload.joiningDate;
        bankRef = payload.bankRef;
        panNumber = payload.panNumber;
        pfNumber = payload.pfNumber;
        photoUrl = payload.photoURL;
        emergencyName = payload.emergencyContact.name;
        emergencyRelation = payload.emergencyContact.relation;
        emergencyPhone = payload.emergencyContact.phone;
        skillsText = parsedSkills.join(", ");
        languagesText = parsedLanguages.join(", ");
        docOffer = payload.documents.offerLetter;
        docAgreement = payload.documents.agreement;
        docBank = payload.documents.bankDetails;

        window.dispatchEvent(
          new CustomEvent("webnocks:profile-updated", {
            detail: { fullName: payload.fullName, photoURL: payload.photoURL }
          })
        );

        draw();
        showNotice("Profile updated and synced across sidebar.");
      } catch (err) {
        showNotice(err?.message || "Could not update profile.", true);
      }
    });

    container.querySelectorAll("[data-prof-nav]").forEach((btn) => {
      btn.addEventListener("click", () => navigateTo?.(btn.dataset.profNav));
    });
  };

  draw();
}
