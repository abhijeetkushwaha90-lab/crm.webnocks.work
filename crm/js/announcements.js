// Company announcements and notice board module for Webnocks CRM
import { db } from "./firebase-config.js";
import { logActivity } from "./auth.js";
import {
  collection,
  getDocs,
  addDoc,
  deleteDoc,
  doc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const PRIORITIES = ["normal", "important", "urgent"];
const REGIONS = ["ALL", "IND", "US", "AUS", "CAN"];

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatDateSafe(value) {
  if (!value) return "-";
  const d = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleDateString("en-US");
}

export async function render({ container, actionsEl, user, profile }) {
  const role = profile.role || "employee";
  const isStaff = role === "admin" || role === "management";
  const isAdmin = role === "admin";
  let regionFilter = "ALL";

  actionsEl.innerHTML = `
    <select id="annRegionFilter" class="input-field input-sm" aria-label="Filter Announcements">
      ${REGIONS.map((r) => `<option value="${r}">${r === "ALL" ? "All Regions" : r}</option>`).join("")}
    </select>
    <button type="button" id="annRefreshBtn" class="btn-ghost">Refresh</button>
  `;

  const loadAnnouncements = async () => {
    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading company announcements...</p></section>`;

    const snap = await getDocs(collection(db, "announcements"));
    const items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
        const aTime = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : 0;
        const bTime = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : 0;
        return bTime - aTime;
      });

    const filtered = items.filter((item) => {
      const reg = (item.region || "ALL").toUpperCase();
      return regionFilter === "ALL" || reg === "ALL" || reg === regionFilter;
    });

    const pinnedCount = items.filter((i) => i.pinned).length;
    const urgentCount = items.filter((i) => i.priority === "urgent").length;

    container.innerHTML = `
      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">Total Notices</div>
          <div class="stat-value">${items.length}</div>
          <div class="stat-meta">Company-wide &amp; regional</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Pinned</div>
          <div class="stat-value">${pinnedCount}</div>
          <div class="stat-meta">Highlighted at top</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Urgent Alerts</div>
          <div class="stat-value ${urgentCount > 0 ? "text-danger" : ""}">${urgentCount}</div>
          <div class="stat-meta">Action required</div>
        </article>
      </section>

      ${
        isStaff
          ? `
            <section class="glass-card p-24 mt-20">
              <h3>Publish Announcement</h3>
              <form id="announcementForm" class="lead-form-grid mt-12">
                <input name="title" class="input-field span-2" placeholder="Announcement Title" required />
                <select name="priority" class="input-field">
                  ${PRIORITIES.map((p) => `<option value="${p}">${p.toUpperCase()}</option>`).join("")}
                </select>
                <select name="region" class="input-field">
                  ${REGIONS.map((r) => `<option value="${r}">${r === "ALL" ? "All Regions" : r}</option>`).join("")}
                </select>
                <label class="checkbox-row">
                  <input name="pinned" type="checkbox" />
                  <span>Pin to Top</span>
                </label>
                <input name="body" class="input-field span-2" placeholder="Message details, policy updates, or deadlines..." required />
                <button type="submit" class="btn-primary">Post Notice</button>
              </form>
              <div id="annFeedback" class="mt-12 muted-text"></div>
            </section>
          `
          : ""
      }

      <section class="mt-20">
        ${
          filtered.length === 0
            ? `<section class="glass-card p-24"><p class="muted-text">No announcements for this region.</p></section>`
            : filtered.map((item) => {
                const badgeClass =
                  item.priority === "urgent"
                    ? "badge-rejected"
                    : item.priority === "important"
                    ? "badge-pending"
                    : "badge-approved";

                return `
                  <article class="glass-card p-24 mt-16" data-ann-id="${escapeHtml(item.id)}">
                    <div class="section-header">
                      <div>
                        <h3>${item.pinned ? "📌 " : ""}${escapeHtml(item.title || "Notice")}</h3>
                        <div class="muted-text small-text">
                          Region: ${escapeHtml(item.region || "ALL")} • Posted: ${escapeHtml(formatDateSafe(item.createdAt))} • By: ${escapeHtml(item.authorName || "Staff")}
                        </div>
                      </div>
                      <div class="action-cell">
                        <span class="badge ${badgeClass}">${escapeHtml((item.priority || "normal").toUpperCase())}</span>
                        ${
                          isAdmin
                            ? `<button type="button" class="btn-ghost btn-sm ann-delete-btn">Delete</button>`
                            : ""
                        }
                      </div>
                    </div>
                    <p class="mt-12">${escapeHtml(item.body || "")}</p>
                  </article>
                `;
              }).join("")
        }
      </section>
    `;

    document.getElementById("announcementForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!isStaff) return;
      const fd = new FormData(e.target);
      const title = String(fd.get("title") || "").trim();
      const body = String(fd.get("body") || "").trim();
      const priority = String(fd.get("priority") || "normal");
      const region = String(fd.get("region") || "ALL");
      const pinned = Boolean(e.target.pinned?.checked);

      const ref = await addDoc(collection(db, "announcements"), {
        title,
        body,
        priority,
        region,
        pinned,
        authorId: user.uid,
        authorName: profile.fullName || profile.email || "Staff",
        createdAt: serverTimestamp()
      });

      await logActivity(user.uid, "announcement.create", "announcement", ref.id, { title, region, pinned });
      document.getElementById("annFeedback").textContent = "Announcement published.";
      e.target.reset();
      await loadAnnouncements();
    });

    container.querySelectorAll(".ann-delete-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isAdmin) return;
        const annId = btn.closest("article")?.dataset.annId;
        if (!annId) return;
        if (!window.confirm("Delete this announcement?")) return;
        await deleteDoc(doc(db, "announcements", annId));
        await logActivity(user.uid, "announcement.delete", "announcement", annId);
        await loadAnnouncements();
      });
    });
  };

  document.getElementById("annRegionFilter")?.addEventListener("change", (e) => {
    regionFilter = e.target.value;
    loadAnnouncements();
  }, { once: true });

  document.getElementById("annRefreshBtn")?.addEventListener("click", loadAnnouncements, { once: true });

  await loadAnnouncements();
}
