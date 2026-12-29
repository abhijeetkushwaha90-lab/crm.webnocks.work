// Application shell, role-based navigation, and module router for Webnocks CRM
import { requireAuthenticatedSession, signOutUser, logActivity } from "./auth.js";

const ROUTE_META = {
  dashboard: { title: "Dashboard", subtitle: "Role-based workspace overview" },
  leads: { title: "Leads", subtitle: "Pipeline, assignments, and follow-ups" },
  projects: { title: "Projects", subtitle: "Client delivery, milestones, and tasks" },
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
    "leads",
    "projects",
    "employees",
    "attendance",
    "leaves",
    "invoices",
    "performance",
    "helpdesk",
    "announcements",
    "reports"
  ],
  employee: [
    "dashboard",
    "leads",
    "projects",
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
  admin: () => import("./admin.js"),
  leads: () => import("./leads.js"),
  employees: () => import("./employees.js"),
  attendance: () => import("./attendance.js"),
  leaves: () => import("./leaves.js"),
  projects: () => import("./projects.js"),
  salary: () => import("./salary.js"),
  invoices: () => import("./invoices.js"),
  performance: () => import("./performance.js"),
  helpdesk: () => import("./helpdesk.js"),
  announcements: () => import("./announcements.js"),
  reports: () => import("./reports.js")
};

let currentSession = null;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setSidebarOpen(open) {
  const sidebar = document.getElementById("sidebar");
  sidebar?.classList.toggle("open", open);
}

function applyRoleNavigation(role) {
  const allowed = new Set(ROLE_ALLOWED_ROUTES[role] || ["dashboard"]);
  document.querySelectorAll(".nav-item").forEach((btn) => {
    const route = btn.dataset.route;
    btn.classList.toggle("hidden", !allowed.has(route));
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
        Signed in as <strong>${escapeHtml(profile.fullName || profile.email)}</strong> (${escapeHtml(profile.role)}).
      </p>
      ${message ? `<p class="text-danger small-text mt-8">${escapeHtml(message)}</p>` : ""}
    </section>
  `;
}

async function navigateTo(route) {
  if (!currentSession) return;
  const { user, profile } = currentSession;
  const allowed = ROLE_ALLOWED_ROUTES[profile.role] || ["dashboard"];
  const safeRoute = allowed.includes(route) ? route : "dashboard";

  if (window.location.hash !== `#${safeRoute}`) {
    window.location.hash = `#${safeRoute}`;
  }

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.route === safeRoute);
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
    renderFallbackModule(safeRoute, profile);
    return;
  }

  try {
    const mod = await loader();
    if (typeof mod.render === "function") {
      await mod.render({ container, actionsEl, user, profile, navigateTo });
    } else {
      renderFallbackModule(safeRoute, profile, "Missing render() export.");
    }
  } catch (err) {
    console.warn(`Module ${safeRoute} failed to load:`, err?.message || err);
    renderFallbackModule(safeRoute, profile, err?.message || "Import error.");
  }

  setSidebarOpen(false);
}

function bindShellEvents() {
  document.getElementById("navMenu")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".nav-item");
    if (!btn) return;
    navigateTo(btn.dataset.route);
  });

  document.getElementById("openSidebarBtn")?.addEventListener("click", () => setSidebarOpen(true));
  document.getElementById("closeSidebarBtn")?.addEventListener("click", () => setSidebarOpen(false));

  document.getElementById("signOutBtn")?.addEventListener("click", async () => {
    if (currentSession?.user) {
      await logActivity(currentSession.user.uid, "auth.signout", "user", currentSession.user.uid);
    }
    await signOutUser(true);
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

  const userNameEl = document.getElementById("userName");
  const userRoleEl = document.getElementById("userRole");
  if (userNameEl) userNameEl.textContent = profile.fullName || profile.email;
  if (userRoleEl) userRoleEl.textContent = (profile.role || "employee").toUpperCase();

  applyRoleNavigation(profile.role);

  const initialRoute = window.location.hash.replace(/^#/, "") || "dashboard";
  navigateTo(initialRoute);
});
