// Projects, client details, employee task assignment, and live project notes module for Webnocks CRM
import { db } from "./firebase-config.js";
import { logActivity } from "./auth.js";
import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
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

function csvCell(value) {
  const s = String(value ?? "").replace(/"/g, '""');
  return `"${s}"`;
}

function calcCombinedProgress(milestones = [], assignedTasks = []) {
  const mList = Array.isArray(milestones) ? milestones : [];
  const tList = Array.isArray(assignedTasks) ? assignedTasks : [];
  const total = mList.length + tList.length;
  if (total === 0) return 0;
  const doneM = mList.filter((t) => Boolean(t?.done)).length;
  const doneT = tList.filter((t) => t?.status === "done").length;
  return Math.round(((doneM + doneT) / total) * 100);
}

function formatDateSafe(value) {
  if (!value) return "TBD";
  const dt = typeof value?.toDate === "function" ? value.toDate() : new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  return dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export async function render({ container, actionsEl, user, profile }) {
  const role = String(profile?.role || "employee").toLowerCase();
  const isStaff = role === "admin" || role === "management";
  const isAdmin = role === "admin";

  let statusFilter = "ALL";
  let assigneeFilter = "ALL";
  let searchText = "";
  let shellBound = false;

  actionsEl.innerHTML = `
    <input id="projSearchInput" class="input-field input-sm" placeholder="Search project / client..." style="width:180px;" />
    <select id="projStatusFilter" class="input-field input-sm" aria-label="Filter Projects">
      <option value="ALL">All Statuses</option>
      ${PROJECT_STATUSES.map((s) => `<option value="${s}">${s}</option>`).join("")}
    </select>
    <button type="button" id="projExportCsvBtn" class="btn-ghost" style="white-space:nowrap;">Export CSV</button>
    <button type="button" id="projRefreshBtn" class="btn-ghost" style="white-space:nowrap;">Refresh</button>
  `;

  let latestProjects = [];
  let latestTasks = [];
  let latestUserMap = new Map();

  const showNotice = (msg, isError = false) => {
    const el = document.getElementById("projNotice");
    if (!el) return;
    el.textContent = msg;
    el.style.display = "block";
    el.style.color = isError ? "#991b1b" : "#0f766e";
    el.style.background = isError ? "#fef2f2" : "#f0fdfa";
    el.style.borderColor = isError ? "#fca5a5" : "#99f6e4";
  };

  const loadProjects = async () => {
    container.innerHTML = `
      <section class="glass-card p-24">
        <p class="muted-text">Loading projects, client details &amp; assigned tasks...</p>
      </section>
    `;

    const projectsQuery = isStaff
      ? collection(db, "projects")
      : query(collection(db, "projects"), where("teamUids", "array-contains", user.uid));

    let projSnap = { docs: [] };
    let usersSnap = { docs: [] };
    let tasksSnap = { docs: [] };

    try {
      [projSnap, usersSnap, tasksSnap] = await Promise.all([
        getDocs(projectsQuery),
        isStaff ? getDocs(collection(db, "users")).catch(() => ({ docs: [] })) : Promise.resolve({ docs: [] }),
        getDocs(collection(db, "projectTasks")).catch(() => ({ docs: [] }))
      ]);
    } catch (err) {
      container.innerHTML = `
        <section class="glass-card p-24">
          <h3>Projects Unavailable</h3>
          <p class="text-danger mt-8">${escapeHtml(err?.message || "Could not load projects.")}</p>
        </section>
      `;
      return;
    }

    const teamUsers = usersSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((u) => (u.status || "active") !== "disabled");

    latestUserMap = new Map(teamUsers.map((u) => [u.id, u.fullName || u.email || u.id]));
    if (!latestUserMap.has(user.uid)) {
      latestUserMap.set(user.uid, profile?.fullName || user.email || user.uid);
    }

    latestTasks = tasksSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const allProjects = projSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const q = searchText.trim().toLowerCase();
    const filtered = allProjects
      .filter((p) => {
        const matchesStatus = statusFilter === "ALL" || (p.status || "planning") === statusFilter;
        if (!matchesStatus) return false;

        const projTasks = latestTasks.filter((t) => t.projectId === p.id);
        const matchesAssignee =
          assigneeFilter === "ALL" ||
          (Array.isArray(p.teamUids) && p.teamUids.includes(assigneeFilter)) ||
          projTasks.some((t) => t.assignedToUid === assigneeFilter);
        if (!matchesAssignee) return false;

        if (!q) return true;
        const hay = `${p.name || ""} ${p.clientName || ""} ${p.summary || ""}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

    latestProjects = allProjects;

    const activeCount = allProjects.filter((p) => p.status === "active").length;
    const completedCount = allProjects.filter((p) => p.status === "completed").length;
    const totalBudget = allProjects.reduce((sum, p) => sum + Number(p.budget || 0), 0);
    const myOpenTasks = latestTasks.filter((t) => t.assignedToUid === user.uid && t.status !== "done").length;

    const assigneeFilterOptions = teamUsers
      .map((u) => `<option value="${escapeHtml(u.id)}" ${assigneeFilter === u.id ? "selected" : ""}>${escapeHtml(u.fullName || u.email || u.id)}</option>`)
      .join("");

    const employeeOptions = teamUsers
      .map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.fullName || u.email || u.id)}</option>`)
      .join("");

    container.innerHTML = `
      <div id="projNotice" style="display:none;padding:12px 16px;border-radius:12px;border:1px solid #99f6e4;font-size:13px;font-weight:600;margin-bottom:16px;"></div>

      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">Total Projects</div>
          <div class="stat-value">${allProjects.length}</div>
          <div class="stat-meta">Active: ${activeCount} • Completed: ${completedCount}</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Pipeline Budget</div>
          <div class="stat-value">$${totalBudget.toLocaleString("en-US")}</div>
          <div class="stat-meta">${isStaff ? "All client projects" : "Your team projects"}</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">${isStaff ? "Assigned Tasks" : "My Open Tasks"}</div>
          <div class="stat-value">${isStaff ? latestTasks.length : myOpenTasks}</div>
          <div class="stat-meta">${isStaff ? "Across all projects" : "Pending / In Progress"}</div>
        </article>
      </section>

      ${
        isStaff
          ? `
            <section class="glass-card p-24 mt-20">
              <div class="section-header">
                <div>
                  <h3 style="margin:0;">Create New Project</h3>
                  <p class="muted-text small-text" style="margin:4px 0 0;">
                    Step 1: Client details • Step 2: Assign internal employees
                  </p>
                </div>
                <select id="projAssigneeFilter" class="input-field input-sm" style="width:auto;" aria-label="Filter by Employee">
                  <option value="ALL">All Employees</option>
                  ${assigneeFilterOptions}
                </select>
              </div>
              <form id="createProjectForm" class="mt-16" style="display:grid;gap:14px;">
                <div style="padding:14px;border:1px solid #99f6e4;background:#f0fdfa;border-radius:12px;">
                  <div style="font-weight:700;color:#0f766e;margin-bottom:10px;">
                    1. Client Details (ग्राहक के लिए)
                  </div>
                  <div class="lead-form-grid">
                    <input name="name" class="input-field" placeholder="Project Name" required />
                    <input name="clientName" class="input-field" placeholder="Client Name" required />
                    <input name="clientContact" class="input-field" placeholder="Client Contact / Email (optional)" />
                    <input name="budget" type="number" min="0" step="100" class="input-field" placeholder="Budget (USD)" />
                    <input name="deadline" type="date" class="input-field" />
                    <select name="status" class="input-field">
                      ${PROJECT_STATUSES.map((s) => `<option value="${s}">${s}</option>`).join("")}
                    </select>
                    <input name="summary" class="input-field span-2" placeholder="Client deliverables / Scope summary" />
                  </div>
                </div>

                <div style="padding:14px;border:1px solid #cbd5e1;background:#f8fafc;border-radius:12px;">
                  <div style="font-weight:700;color:#1e293b;margin-bottom:6px;">
                    2. Internal Employee Assignment (कर्मचारियों के लिए — Client को नहीं दिखेगा)
                  </div>
                  <div class="muted-text small-text" style="margin-bottom:8px;">
                    Select team members who will execute tasks inside this project:
                  </div>
                  <select name="teamMembers" class="input-field" multiple size="3" title="Select internal employees">
                    ${employeeOptions}
                  </select>
                </div>

                <div>
                  <button type="submit" class="btn-primary">Create Project</button>
                </div>
              </form>
            </section>
          `
          : ""
      }

      <section class="projects-grid mt-20">
        ${
          filtered.length === 0
            ? `<section class="glass-card p-24"><p class="muted-text">No projects found for this filter.</p></section>`
            : filtered.map((proj) => {
                const milestones = Array.isArray(proj.tasks) ? proj.tasks : [];
                const projTasks = latestTasks.filter((t) => {
                  if (t.projectId !== proj.id) return false;
                  return isStaff ? true : t.assignedToUid === user.uid;
                });
                const notes = Array.isArray(proj.projectNotes) ? proj.projectNotes : [];
                const progress = calcCombinedProgress(milestones, projTasks);
                const teamList = Array.isArray(proj.teamUids) ? proj.teamUids : [];
                const teamLabels = teamList
                  .map((uid) => latestUserMap.get(uid) || uid)
                  .join(", ");

                return `
                  <article class="glass-card p-24 project-card" data-proj-id="${escapeHtml(proj.id)}">
                    <div class="section-header">
                      <div>
                        <h3>${escapeHtml(proj.name || "Untitled Project")}</h3>
                        <div class="muted-text small-text">Due: ${escapeHtml(formatDateSafe(proj.deadline))} • Budget: $${Number(proj.budget || 0).toLocaleString("en-US")}</div>
                      </div>
                      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                        <span class="badge">Client: ${escapeHtml(proj.clientName || "-")}</span>
                        <span class="badge">Team: ${teamList.length}</span>
                        <span class="badge status-${escapeHtml(proj.status || "planning")}">${escapeHtml(proj.status || "planning")}</span>
                        ${isAdmin ? `<button type="button" class="btn-ghost btn-sm proj-delete-btn">Delete</button>` : ""}
                      </div>
                    </div>

                    <div class="mt-12" style="padding:12px 14px;background:#f0fdfa;border:1px solid #99f6e4;border-radius:10px;">
                      <div style="font-weight:700;color:#0f766e;">Client Details: ${escapeHtml(proj.clientName || "-")}</div>
                      ${proj.clientContact ? `<div class="muted-text small-text">Contact: ${escapeHtml(proj.clientContact)}</div>` : ""}
                      <div class="small-text mt-4">${escapeHtml(proj.summary || "No client scope notes.")}</div>
                    </div>

                    <div class="mt-10" style="padding:10px 14px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;">
                      <div style="font-weight:700;color:#1e293b;">Internal Team (Employees)</div>
                      <div class="muted-text small-text mt-4">${escapeHtml(teamLabels || "Unassigned")}</div>
                    </div>

                    <div class="progress-row mt-12">
                      <div class="progress-bar"><span style="width:${progress}%"></span></div>
                      <strong class="small-text">${progress}%</strong>
                    </div>

                    <div class="mt-16">
                      <h4 style="margin:0 0 8px;">Team Tasks (${projTasks.length})</h4>
                      ${
                        isStaff
                          ? `
                            <form class="proj-assign-task-form" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:10px;">
                              <input name="title" class="input-field input-sm" placeholder="Task Name (e.g. UI Design)" required />
                              <select name="assignedToUid" class="input-field input-sm" required>
                                <option value="">Assign employee...</option>
                                ${employeeOptions}
                              </select>
                              <select name="priority" class="input-field input-sm">
                                <option value="normal">Normal</option>
                                <option value="high">High</option>
                                <option value="urgent">Urgent</option>
                              </select>
                              <input name="dueDate" type="date" class="input-field input-sm" value="${escapeHtml(proj.deadline || "")}" />
                              <input name="details" class="input-field input-sm" placeholder="Initial brief / link (optional)" style="grid-column:span 2;" />
                              <button type="submit" class="btn-primary btn-sm">+ Give Task</button>
                            </form>
                          `
                          : ""
                      }
                      <div class="table-wrap">
                        <table class="data-table">
                          <thead>
                            <tr>
                              <th>Task Name &amp; Details</th>
                              <th>Employee</th>
                              <th>Priority</th>
                              <th>Due</th>
                              <th>Status &amp; Update</th>
                            </tr>
                          </thead>
                          <tbody>
                            ${
                              projTasks.length === 0
                                ? `<tr><td colspan="5" class="muted-text">No tasks given yet.</td></tr>`
                                : projTasks.map((t) => `
                                    <tr data-task-id="${escapeHtml(t.id)}">
                                      <td>
                                        <div style="font-weight:700;">${escapeHtml(t.title || "-")}</div>
                                        ${t.details ? `<div class="muted-text small-text">${escapeHtml(t.details)}</div>` : ""}
                                        ${t.lastNote ? `<div class="small-text" style="color:#0f766e;">Update: ${escapeHtml(t.lastNote)}</div>` : ""}
                                      </td>
                                      <td>${escapeHtml(latestUserMap.get(t.assignedToUid) || t.assignedToUid || "-")}</td>
                                      <td><span class="badge">${escapeHtml(t.priority || "normal")}</span></td>
                                      <td>${escapeHtml(formatDateSafe(t.dueDate))}</td>
                                      <td>
                                        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                                          <select class="input-field input-sm task-status-select" style="width:auto;">
                                            <option value="todo" ${t.status === "todo" ? "selected" : ""}>todo</option>
                                            <option value="in_progress" ${t.status === "in_progress" ? "selected" : ""}>in_progress</option>
                                            <option value="done" ${t.status === "done" ? "selected" : ""}>done</option>
                                          </select>
                                          <input class="input-field input-sm task-note-input" placeholder="Add detail / note..." value="${escapeHtml(t.lastNote || "")}" style="width:130px;" />
                                          <button type="button" class="btn-ghost btn-sm task-save-btn">Save</button>
                                          ${isStaff ? `<button type="button" class="btn-ghost btn-sm task-delete-btn">✕</button>` : ""}
                                        </div>
                                      </td>
                                    </tr>
                                  `).join("")
                            }
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div class="mt-16" style="padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">
                      <h4 style="margin:0 0 8px;">Project Details &amp; Updates (${notes.length})</h4>
                      <ul class="task-list" style="margin:0 0 10px;">
                        ${
                          notes.length === 0
                            ? `<li class="muted-text small-text">No project updates added yet.</li>`
                            : notes.slice(-6).reverse().map((n) => `
                                <li class="small-text">
                                  <strong>${escapeHtml(n.authorName || "Member")}:</strong> ${escapeHtml(n.text || "")}
                                  ${n.link ? ` · <a href="${escapeHtml(n.link)}" target="_blank" rel="noopener">Link</a>` : ""}
                                </li>
                              `).join("")
                        }
                      </ul>
                      <form class="inline-form proj-add-note-form" style="gap:8px;flex-wrap:wrap;">
                        <input name="noteText" class="input-field input-sm" placeholder="Add project detail / feedback / update..." required style="flex:1;min-width:200px;" />
                        <input name="noteLink" class="input-field input-sm" placeholder="Drive / Doc link (optional)" style="width:180px;" />
                        <button type="submit" class="btn-ghost btn-sm">Add Detail</button>
                      </form>
                    </div>

                    <ul class="task-list mt-16">
                      ${
                        milestones.length === 0
                          ? `<li class="muted-text small-text">No milestones added yet.</li>`
                          : milestones.map((t, idx) => `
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
                      <input name="taskTitle" class="input-field input-sm" placeholder="Add milestone..." required />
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

    document.getElementById("projAssigneeFilter")?.addEventListener("change", (e) => {
      assigneeFilter = e.target.value;
      loadProjects();
    });

    document.getElementById("createProjectForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!isStaff) return;
      const fd = new FormData(e.target);
      const selectedSelect = e.target.querySelector("select[name='teamMembers']");
      const selectedUids = selectedSelect
        ? Array.from(selectedSelect.selectedOptions).map((opt) => opt.value)
        : [];
      const teamUids = Array.from(new Set([user.uid, ...selectedUids]));

      try {
        const ref = await addDoc(collection(db, "projects"), {
          name: String(fd.get("name") || "").trim(),
          clientName: String(fd.get("clientName") || "").trim(),
          clientContact: String(fd.get("clientContact") || "").trim(),
          budget: Math.max(0, Number(fd.get("budget") || 0)),
          deadline: String(fd.get("deadline") || ""),
          status: String(fd.get("status") || "planning"),
          summary: String(fd.get("summary") || "").trim(),
          teamUids,
          tasks: [],
          projectNotes: [],
          progress: 0,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "project.create", "project", ref.id, { name: fd.get("name") });
        e.target.reset();
        await loadProjects();
        showNotice("Project created.");
      } catch (err) {
        showNotice(err?.message || "Failed to create project.", true);
      }
    });

    container.querySelectorAll(".proj-delete-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isAdmin) return;
        const projId = btn.closest(".project-card")?.dataset.projId;
        if (!projId) return;
        try {
          await deleteDoc(doc(db, "projects", projId));
          await logActivity(user.uid, "project.delete", "project", projId);
          await loadProjects();
          showNotice("Project deleted.");
        } catch (err) {
          showNotice(err?.message || "Failed to delete project.", true);
        }
      });
    });

    container.querySelectorAll(".proj-assign-task-form").forEach((form) => {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!isStaff) return;
        const projId = form.closest(".project-card")?.dataset.projId;
        const proj = allProjects.find((p) => p.id === projId);
        if (!proj) return;

        const fd = new FormData(form);
        const assignedToUid = String(fd.get("assignedToUid") || "").trim();
        const title = String(fd.get("title") || "").trim();
        if (!assignedToUid || !title) return;

        try {
          const nextTeam = Array.from(new Set([...(proj.teamUids || []), assignedToUid]));
          const ref = await addDoc(collection(db, "projectTasks"), {
            projectId: projId,
            title,
            details: String(fd.get("details") || "").trim(),
            priority: String(fd.get("priority") || "normal"),
            dueDate: String(fd.get("dueDate") || ""),
            assignedToUid,
            status: "todo",
            lastNote: "",
            assignedBy: user.uid,
            createdAt: serverTimestamp()
          });
          await updateDoc(doc(db, "projects", projId), {
            teamUids: nextTeam,
            updatedAt: serverTimestamp()
          });
          await logActivity(user.uid, "project.task_assign", "projectTask", ref.id, { projectId: projId, assignedToUid });
          await loadProjects();
          showNotice("Task given to employee.");
        } catch (err) {
          showNotice(err?.message || "Failed to give task.", true);
        }
      });
    });

    container.querySelectorAll(".proj-add-note-form").forEach((form) => {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const projId = form.closest(".project-card")?.dataset.projId;
        const proj = allProjects.find((p) => p.id === projId);
        if (!proj) return;

        const fd = new FormData(form);
        const text = String(fd.get("noteText") || "").trim();
        const link = String(fd.get("noteLink") || "").trim();
        if (!text) return;

        const nextNotes = [
          ...(Array.isArray(proj.projectNotes) ? proj.projectNotes : []),
          {
            text,
            link,
            authorUid: user.uid,
            authorName: profile?.fullName || user.email || "Member",
            createdAt: new Date().toISOString()
          }
        ];

        try {
          await updateDoc(doc(db, "projects", projId), {
            projectNotes: nextNotes,
            updatedAt: serverTimestamp()
          });
          await logActivity(user.uid, "project.note_add", "project", projId);
          await loadProjects();
          showNotice("Project detail added.");
        } catch (err) {
          showNotice(err?.message || "Failed to add detail.", true);
        }
      });
    });

    container.querySelectorAll(".task-save-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const tr = btn.closest("tr");
        const taskId = tr?.dataset.taskId;
        if (!taskId) return;
        const statusVal = tr.querySelector(".task-status-select")?.value || "todo";
        const noteVal = String(tr.querySelector(".task-note-input")?.value || "").trim();
        try {
          await updateDoc(doc(db, "projectTasks", taskId), {
            status: statusVal,
            lastNote: noteVal,
            updatedBy: user.uid,
            updatedAt: serverTimestamp()
          });
          await logActivity(user.uid, "project.task_update", "projectTask", taskId, { status: statusVal });
          await loadProjects();
          showNotice("Task update saved.");
        } catch (err) {
          showNotice(err?.message || "Failed to save task update.", true);
        }
      });
    });

    container.querySelectorAll(".task-delete-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!isStaff) return;
        const taskId = btn.closest("tr")?.dataset.taskId;
        if (!taskId) return;
        try {
          await deleteDoc(doc(db, "projectTasks", taskId));
          await loadProjects();
          showNotice("Task removed.");
        } catch (err) {
          showNotice(err?.message || "Failed to remove task.", true);
        }
      });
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
        const projTasks = latestTasks.filter((t) => t.projectId === projId);
        try {
          await updateDoc(doc(db, "projects", projId), {
            tasks: nextTasks,
            progress: calcCombinedProgress(nextTasks, projTasks),
            updatedAt: serverTimestamp()
          });
          await logActivity(user.uid, "project.task_add", "project", projId, { title });
          await loadProjects();
        } catch (err) {
          showNotice(err?.message || "Failed to add milestone.", true);
        }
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
        const projTasks = latestTasks.filter((t) => t.projectId === projId);
        try {
          await updateDoc(doc(db, "projects", projId), {
            tasks: nextTasks,
            progress: calcCombinedProgress(nextTasks, projTasks),
            updatedAt: serverTimestamp()
          });
          await logActivity(user.uid, "project.task_toggle", "project", projId, { idx, done: cb.checked });
          await loadProjects();
        } catch (err) {
          showNotice(err?.message || "Failed to update milestone.", true);
        }
      });
    });

    container.querySelectorAll(".proj-status-select").forEach((sel) => {
      sel.addEventListener("change", async () => {
        if (!isStaff) return;
        const projId = sel.closest(".project-card")?.dataset.projId;
        if (!projId) return;
        try {
          await updateDoc(doc(db, "projects", projId), {
            status: sel.value,
            updatedAt: serverTimestamp()
          });
          await logActivity(user.uid, "project.status", "project", projId, { status: sel.value });
          await loadProjects();
        } catch (err) {
          showNotice(err?.message || "Failed to update status.", true);
        }
      });
    });
  };

  if (!shellBound) {
    shellBound = true;
    document.getElementById("projStatusFilter")?.addEventListener("change", (e) => {
      statusFilter = e.target.value;
      loadProjects();
    });
    document.getElementById("projSearchInput")?.addEventListener("input", (e) => {
      searchText = e.target.value;
      loadProjects();
    });
    document.getElementById("projRefreshBtn")?.addEventListener("click", loadProjects);
    document.getElementById("projExportCsvBtn")?.addEventListener("click", () => {
      const headers = ["Project", "Client", "Contact", "Status", "Budget", "Deadline", "Task", "Assignee", "Priority", "Task Status", "Note"];
      const rows = [headers.map(csvCell).join(",")];
      latestProjects.forEach((p) => {
        const pTasks = latestTasks.filter((t) => t.projectId === p.id);
        if (pTasks.length === 0) {
          rows.push([p.name, p.clientName, p.clientContact || "", p.status, p.budget, p.deadline, "", "", "", "", ""].map(csvCell).join(","));
        } else {
          pTasks.forEach((t) => {
            rows.push([
              p.name,
              p.clientName,
              p.clientContact || "",
              p.status,
              p.budget,
              p.deadline,
              t.title,
              latestUserMap.get(t.assignedToUid) || t.assignedToUid,
              t.priority,
              t.status,
              t.lastNote
            ].map(csvCell).join(","));
          });
        }
      });
      const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "webnocks-projects-tasks.csv";
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  await loadProjects();
}
