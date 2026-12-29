// Projects, milestones, and team delivery module for Webnocks CRM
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

const PROJECT_STATUSES = ["planning", "active", "on_hold", "completed"];

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function calcProgress(tasks = []) {
  if (!Array.isArray(tasks) || tasks.length === 0) return 0;
  const doneCount = tasks.filter((t) => t.done).length;
  return Math.round((doneCount / tasks.length) * 100);
}

export async function render({ container, actionsEl, user, profile }) {
  const role = profile.role || "employee";
  const isStaff = role === "admin" || role === "management";
  const isAdmin = role === "admin";
  let statusFilter = "ALL";

  actionsEl.innerHTML = `
    <select id="projStatusFilter" class="input-field input-sm" aria-label="Filter Projects">
      <option value="ALL">All Statuses</option>
      ${PROJECT_STATUSES.map((s) => `<option value="${s}">${s}</option>`).join("")}
    </select>
    <button type="button" id="projRefreshBtn" class="btn-ghost">Refresh</button>
  `;

  const loadProjects = async () => {
    container.innerHTML = `
      <section class="glass-card p-24">
        <p class="muted-text">Loading projects...</p>
      </section>
    `;

    const projectsQuery = isStaff
      ? collection(db, "projects")
      : query(collection(db, "projects"), where("teamUids", "array-contains", user.uid));

    const [projSnap, usersSnap] = await Promise.all([
      getDocs(projectsQuery),
      isStaff ? getDocs(collection(db, "users")) : Promise.resolve({ docs: [] })
    ]);

    const teamUsers = usersSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((u) => u.status === "active");
    const nameMap = new Map(teamUsers.map((u) => [u.id, u.fullName || u.email || u.id]));

    const allProjects = projSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const filtered = allProjects.filter(
      (p) => statusFilter === "ALL" || (p.status || "planning") === statusFilter
    );

    const activeCount = allProjects.filter((p) => p.status === "active").length;
    const completedCount = allProjects.filter((p) => p.status === "completed").length;
    const totalBudget = allProjects.reduce((sum, p) => sum + Number(p.budget || 0), 0);

    container.innerHTML = `
      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">Total Projects</div>
          <div class="stat-value">${allProjects.length}</div>
          <div class="stat-meta">Active: ${activeCount} • Completed: ${completedCount}</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Pipeline Budget</div>
          <div class="stat-value">$${totalBudget.toLocaleString("en-US")}</div>
          <div class="stat-meta">${isStaff ? "All assigned client work" : "Your team projects"}</div>
        </article>
      </section>

      ${
        isStaff
          ? `
            <section class="glass-card p-24 mt-20">
              <h3>Create New Project</h3>
              <form id="createProjectForm" class="lead-form-grid mt-12">
                <input name="name" class="input-field" placeholder="Project Name" required />
                <input name="clientName" class="input-field" placeholder="Client Name" required />
                <input name="budget" type="number" min="0" step="100" class="input-field" placeholder="Budget (USD)" />
                <input name="deadline" type="date" class="input-field" />
                <select name="status" class="input-field">
                  ${PROJECT_STATUSES.map((s) => `<option value="${s}">${s}</option>`).join("")}
                </select>
                <select name="teamMembers" class="input-field" multiple size="2" title="Select team members">
                  ${teamUsers.map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.fullName || u.email)}</option>`).join("")}
                </select>
                <input name="summary" class="input-field span-2" placeholder="Deliverables / Scope summary" />
                <button type="submit" class="btn-primary">Create Project</button>
              </form>
              <div id="projFeedback" class="mt-12 muted-text"></div>
            </section>
          `
          : ""
      }

      <section class="projects-grid mt-20">
        ${
          filtered.length === 0
            ? `<section class="glass-card p-24"><p class="muted-text">No projects found for this filter.</p></section>`
            : filtered.map((proj) => {
                const tasks = Array.isArray(proj.tasks) ? proj.tasks : [];
                const progress = calcProgress(tasks);
                const teamLabels = (proj.teamUids || [])
                  .map((uid) => nameMap.get(uid) || uid)
                  .join(", ");

                return `
                  <article class="glass-card p-24 project-card" data-proj-id="${escapeHtml(proj.id)}">
                    <div class="section-header">
                      <div>
                        <h3>${escapeHtml(proj.name || "Untitled Project")}</h3>
                        <div class="muted-text small-text">Client: ${escapeHtml(proj.clientName || "-")} • Due: ${escapeHtml(proj.deadline || "TBD")}</div>
                      </div>
                      <span class="badge status-${escapeHtml(proj.status || "planning")}">${escapeHtml(proj.status || "planning")}</span>
                    </div>

                    <p class="mt-12 small-text">${escapeHtml(proj.summary || "No scope notes.")}</p>
                    <div class="muted-text small-text mt-8">Team: ${escapeHtml(teamLabels || "Unassigned")} • Budget: $${Number(proj.budget || 0).toLocaleString("en-US")}</div>

                    <div class="progress-row mt-12">
                      <div class="progress-bar"><span style="width:${progress}%"></span></div>
                      <strong class="small-text">${progress}%</strong>
                    </div>

                    <ul class="task-list mt-12">
                      ${
                        tasks.length === 0
                          ? `<li class="muted-text small-text">No milestones added yet.</li>`
                          : tasks.map((t, idx) => `
                              <li>
                                <label class="checkbox-row">
                                  <input type="checkbox" class="proj-task-toggle" data-task-idx="${idx}" ${t.done ? "checked" : ""} />
                                  <span class="${t.done ? "line-through muted-text" : ""}">${escapeHtml(t.title)}</span>
                                </label>
                              </li>
                            `).join("")
                      }
                    </ul>

                    <form class="inline-form mt-12 proj-add-task-form">
                      <input name="taskTitle" class="input-field input-sm" placeholder="Add milestone / task..." required />
                      <button type="submit" class="btn-ghost btn-sm">Add</button>
                    </form>

                    ${
                      isStaff
                        ? `
                          <div class="proj-footer mt-16">
                            <select class="input-field input-sm proj-status-select">
                              ${PROJECT_STATUSES.map((s) => `<option value="${s}" ${s === (proj.status || "planning") ? "selected" : ""}>${s}</option>`).join("")}
                            </select>
                            ${isAdmin ? `<span class="muted-text small-text">Admin controls enabled</span>` : ""}
                          </div>
                        `
                        : ""
                    }
                  </article>
                `;
              }).join("")
        }
      </section>
    `;

    document.getElementById("createProjectForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!isStaff) return;
      const fd = new FormData(e.target);
      const selectedSelect = e.target.querySelector("select[name='teamMembers']");
      const selectedUids = selectedSelect
        ? Array.from(selectedSelect.selectedOptions).map((opt) => opt.value)
        : [];
      const teamUids = Array.from(new Set([user.uid, ...selectedUids]));

      const ref = await addDoc(collection(db, "projects"), {
        name: String(fd.get("name") || "").trim(),
        clientName: String(fd.get("clientName") || "").trim(),
        budget: Math.max(0, Number(fd.get("budget") || 0)),
        deadline: String(fd.get("deadline") || ""),
        status: String(fd.get("status") || "planning"),
        summary: String(fd.get("summary") || "").trim(),
        teamUids,
        tasks: [],
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      await logActivity(user.uid, "project.create", "project", ref.id, { name: fd.get("name") });
      e.target.reset();
      await loadProjects();
    });

    container.querySelectorAll(".proj-add-task-form").forEach((form) => {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const card = form.closest(".project-card");
        const projId = card?.dataset.projId;
        const proj = allProjects.find((p) => p.id === projId);
        if (!proj) return;

        const title = String(new FormData(form).get("taskTitle") || "").trim();
        if (!title) return;

        const nextTasks = [...(proj.tasks || []), { title, done: false }];
        await updateDoc(doc(db, "projects", projId), {
          tasks: nextTasks,
          progress: calcProgress(nextTasks),
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "project.task_add", "project", projId, { title });
        await loadProjects();
      });
    });

    container.querySelectorAll(".proj-task-toggle").forEach((cb) => {
      cb.addEventListener("change", async () => {
        const card = cb.closest(".project-card");
        const projId = card?.dataset.projId;
        const idx = Number(cb.dataset.taskIdx);
        const proj = allProjects.find((p) => p.id === projId);
        if (!proj || !Array.isArray(proj.tasks) || !proj.tasks[idx]) return;

        const nextTasks = proj.tasks.map((t, i) => (i === idx ? { ...t, done: cb.checked } : t));
        await updateDoc(doc(db, "projects", projId), {
          tasks: nextTasks,
          progress: calcProgress(nextTasks),
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "project.task_toggle", "project", projId, { idx, done: cb.checked });
        await loadProjects();
      });
    });

    container.querySelectorAll(".proj-status-select").forEach((sel) => {
      sel.addEventListener("change", async () => {
        if (!isStaff) return;
        const projId = sel.closest(".project-card")?.dataset.projId;
        if (!projId) return;
        await updateDoc(doc(db, "projects", projId), {
          status: sel.value,
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "project.status", "project", projId, { status: sel.value });
        await loadProjects();
      });
    });
  };

  document.getElementById("projStatusFilter")?.addEventListener("change", (e) => {
    statusFilter = e.target.value;
    loadProjects();
  }, { once: true });

  document.getElementById("projRefreshBtn")?.addEventListener("click", loadProjects, { once: true });

  await loadProjects();
}
