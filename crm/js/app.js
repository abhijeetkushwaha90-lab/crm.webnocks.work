// Application shell, role-based navigation, live profile sync, and module router for Webnocks CRM
import { requireAuthenticatedSession, signOutUser, logActivity } from "./auth.js";

const ROUTE_META = {
  dashboard: { title: "Dashboard", subtitle: "Role-based workspace overview" },
  profile: { title: "Profile", subtitle: "Personal info, password reset, and work details" },
  leads: { title: "Leads", subtitle: "Pipeline, assignments, and follow-ups" },
  projects: { title: "Projects", subtitle: "Client delivery, milestones, and tasks" },
  "daily-tasks": { title: "Daily Tasks", subtitle: "Daily employee assignments, start, and completion" },
  employees: { title: "Team", subtitle: "Profiles, departments, and reporting lines" },
  attendance: { title: "Attendance", subtitle: "Check-in/out, logs, and corrections" },
  leaves: { title: "Leaves", subtitle: "Balances, 2027 holidays, requests, and approvals" },
  salary: { title: "Salary & Payslips", subtitle: "Compensation records and slips" },
  invoices: { title: "Proposals & Invoices", subtitle: "Quotes, billing, and payment status" },
  performance: { title: "Performance", subtitle: "Targets, KPIs, and EOD reports" },
  helpdesk: { title: "Helpdesk", subtitle: "Corporate tickets, replies, and resolutions" },
  announcements: { title: "Announcements", subtitle: "Company updates and alerts" },
  reports: { title: "Reports", subtitle: "Exports and executive summaries" },
  admin: { title: "Admin Control", subtitle: "Approvals, invite codes, logs, and backups" }
};

const ROLE_ALLOWED_ROUTES = {
  admin: Object.keys(ROUTE_META),
  management: [
    "dashboard",
    "profile",
    "leads",
    "projects",
    "daily-tasks",
    "employees",
    "attendance",
    "leaves",
    "salary",
    "invoices",
    "performance",
    "helpdesk",
    "announcements",
    "reports"
  ],
  employee: [
    "dashboard",
    "profile",
    "leads",
    "projects",
    "daily-tasks",
    "attendance",
    "leaves",
    "salary",
    "performance",
    "helpdesk",
    "announcements"
  ]
};

const MODULE_LOADERS = {
  dashboard: () => import("./dashboard.js"),
  profile: () => import("./profile.js"),
  admin: () => import("./admin.js"),
  leads: () => import("./leads.js"),
  projects: () => import("./projects.js"),
  "daily-tasks": () => import("./dailyTasks.js"),
  employees: () => import("./employees.js"),
  attendance: () => import("./attendance.js"),
  leaves: () => import("./leaves.js"),
  salary: () => import("./salary.js"),
  invoices: () => import("./invoices.js"),
  performance: () => import("./performance.js"),
  helpdesk: () => import("./helpdesk.js"),
  announcements: () => import("./announcements.js"),
  reports: () => import("./reports.js")
};

let currentSession = null;
let navigationSeq = 0;
let shellBound = false;

function normalizeRole(role) {
  const clean = String(role || "employee").trim().toLowerCase();
  return ROLE_ALLOWED_ROUTES[clean] ? clean : "employee";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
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

function applyUserCard(profile, role) {
  const displayName = profile?.fullName || profile?.email || "User";
  const photoUrl = profile?.photoURL || profile?.photoUrl || "";
  const userNameEl = document.getElementById("userName");
  const userRoleEl = document.getElementById("userRole");
  const userAvatarEl = document.getElementById("userAvatar");

  if (userNameEl) userNameEl.textContent = displayName;
  if (userRoleEl) userRoleEl.textContent = normalizeRole(role || profile?.role).toUpperCase();

  if (userAvatarEl) {
    if (isSafePhotoSrc(photoUrl)) {
      userAvatarEl.innerHTML = `<img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(displayName)}" style="width:100%;height:100%;object-fit:cover;border-radius:inherit;" />`;
    } else {
      userAvatarEl.textContent = displayName.charAt(0).toUpperCase() || "W";
    }
  }
}

function setSidebarOpen(open) {
  const sidebar = document.getElementById("sidebar");
  const backdrop = document.getElementById("sidebarBackdrop");
  sidebar?.classList.toggle("open", open);
  backdrop?.classList.toggle("open", open);
}

function applyRoleNavigation(role) {
  const normalizedRole = normalizeRole(role);
  const allowed = new Set(ROLE_ALLOWED_ROUTES[normalizedRole]);
  document.querySelectorAll(".nav-item").forEach((btn) => {
    const route = btn.dataset.route;
    const isAllowed = allowed.has(route);
    btn.classList.toggle("hidden", !isAllowed);
    btn.setAttribute("aria-hidden", String(!isAllowed));
  });
}

function renderFallbackModule(route, profile, message = "") {
  const container = document.getElementById("viewContainer");
  if (!container) return;
  const meta = ROUTE_META[route] || ROUTE_META.dashboard;

  container.innerHTML = `
    <section class="glass-card p-24">
      <h2>${escapeHtml(meta.title)}</h2>
      <p class="muted-text mt-8">
        Module <code>crm/js/${escapeHtml(route)}.js</code> is unavailable.
        Signed in as <strong>${escapeHtml(profile.fullName || profile.email || "User")}</strong> (${escapeHtml(normalizeRole(profile.role))}).
      </p>
      ${message ? `<p class="text-danger small-text mt-8">${escapeHtml(message)}</p>` : ""}
    </section>
  `;
}

async function navigateTo(route) {
  if (!currentSession) return;
  const seq = ++navigationSeq;
  const { user, profile } = currentSession;
  const role = normalizeRole(profile.role);
  const allowed = ROLE_ALLOWED_ROUTES[role];
  const cleanRoute = String(route || "dashboard").replace(/^#/, "").trim().toLowerCase();
  const safeRoute = allowed.includes(cleanRoute) ? cleanRoute : "dashboard";

  if (window.location.hash !== `#${safeRoute}`) {
    window.location.hash = `#${safeRoute}`;
  }

  document.querySelectorAll(".nav-item").forEach((btn) => {
    const isActive = btn.dataset.route === safeRoute;
    btn.classList.toggle("active", isActive);
    if (isActive) {
      btn.setAttribute("aria-current", "page");
    } else {
      btn.removeAttribute("aria-current");
    }
  });

  const meta = ROUTE_META[safeRoute];
  const pageTitleEl = document.getElementById("pageTitle");
  const pageSubtitleEl = document.getElementById("pageSubtitle");
  const actionsEl = document.getElementById("topbarActions");
  const container = document.getElementById("viewContainer");

  if (pageTitleEl) pageTitleEl.textContent = meta.title;
  if (pageSubtitleEl) pageSubtitleEl.textContent = meta.subtitle;
  if (actionsEl) actionsEl.innerHTML = "";
  if (container) {
    container.innerHTML = `<section class="glass-card p-24"><p class="muted-text">Loading ${escapeHtml(meta.title)}...</p></section>`;
  }

  const loader = MODULE_LOADERS[safeRoute];
  if (!loader) {
    if (seq === navigationSeq) renderFallbackModule(safeRoute, profile);
    return;
  }

  try {
    const mod = await loader();
    if (seq !== navigationSeq) return;
    if (typeof mod.render === "function") {
      await mod.render({ container, actionsEl, user, profile: { ...profile, role }, navigateTo });
    } else {
      renderFallbackModule(safeRoute, profile, "Missing render() export.");
    }
  } catch (err) {
    if (seq !== navigationSeq) return;
    console.warn(`Module ${safeRoute} failed to load:`, err?.message || err);
    renderFallbackModule(safeRoute, profile, err?.message || "Import error.");
  }

  setSidebarOpen(false);
}

function bindShellEvents() {
  if (shellBound) return;
  shellBound = true;

  document.getElementById("navMenu")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".nav-item");
    if (!btn || btn.classList.contains("hidden")) return;
    navigateTo(btn.dataset.route);
  });

  const userCard =
    document.getElementById("userCard") ||
    document.getElementById("userName")?.closest(".sidebar-footer, .user-card, [data-user-card]");
  if (userCard) {
    userCard.style.cursor = "pointer";
    userCard.addEventListener("click", (e) => {
      if (e.target.closest("#signOutBtn")) return;
      navigateTo("profile");
    });
  }

  document.getElementById("openSidebarBtn")?.addEventListener("click", () => setSidebarOpen(true));
  document.getElementById("closeSidebarBtn")?.addEventListener("click", () => setSidebarOpen(false));
  document.getElementById("sidebarBackdrop")?.addEventListener("click", () => setSidebarOpen(false));

  document.getElementById("signOutBtn")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (currentSession?.user) {
      try {
        await logActivity(currentSession.user.uid, "auth.signout", "user", currentSession.user.uid);
      } catch {
        // Ignore logging failure during sign out
      }
    }
    await signOutUser(true);
  });

  window.addEventListener("webnocks:profile-updated", (e) => {
    if (!currentSession) return;
    const detail = e?.detail || {};
    currentSession.profile = {
      ...currentSession.profile,
      ...(detail.fullName !== undefined ? { fullName: detail.fullName } : {}),
      ...(detail.photoURL !== undefined ? { photoURL: detail.photoURL } : {})
    };
    applyUserCard(currentSession.profile, currentSession.profile.role);
  });

  window.addEventListener("hashchange", () => {
    const route = window.location.hash.replace(/^#/, "") || "dashboard";
    navigateTo(route);
  });
}

bindShellEvents();

requireAuthenticatedSession((session) => {
  currentSession = session;
  const { profile } = session;
  const role = normalizeRole(profile.role);

  applyUserCard(profile, role);
  applyRoleNavigation(role);

  const initialRoute = window.location.hash.replace(/^#/, "") || "dashboard";
  navigateTo(initialRoute);
});
