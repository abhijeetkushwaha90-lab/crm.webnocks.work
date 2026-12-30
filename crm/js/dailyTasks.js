// Daily employee task assignment & status board for Webnocks CRM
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

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function todayKeyLocal() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function computeBucket(task, todayKey) {
  if (task.status === "done") return "done";
  if (task.status === "in_progress") return "in_progress";
  const taskDate = String(task.taskDate || todayKey);
  if (taskDate > todayKey) return "upcoming";
  return "pending";
}

export async function render({ container, actionsEl, user, profile }) {
  const role = String(profile?.role || "employee").toLowerCase();
  const canAssign = role === "admin" || role === "management";
  const todayKey = todayKeyLocal();

  let selectedDate = todayKey;
  let bucketFilter = "all";
  let employeeFilter = "ALL";
  let shellBound = false;

  actionsEl.innerHTML = `
    <input id="dtDateFilter" type="date" class="input-field input-sm" value="${escapeHtml(selectedDate)}" />
    <select id="dtBucketFilter" class="input-field input-sm" aria-label="Filter Status">
      <option value="all">All Buckets</option>
      <option value="pending">Pending</option>
      <option value="in_progress">In Progress</option>
      <option value="upcoming">Upcoming</option>
      <option value="done">Done</option>
    </select>
    <button type="button" id="dtRefreshBtn" class="btn-ghost" style="white-space:nowrap;">Refresh</button>
  `;

  const showNotice = (msg, isError = false) => {
    const el = document.getElementById("dtNotice");
    if (!el) return;
    el.textContent = msg;
    el.style.display = "block";
    el.style.color = isError ? "#991b1b" : "#0f766e";
    el.style.background = isError ? "#fef2f2" : "#f0fdfa";
    el.style.borderColor = isError ? "#fca5a5" : "#99f6e4";
  };

  const loadBoard = async () => {
    container.innerHTML = `
      <section class="glass-card p-24">
        <p class="muted-text">Loading daily tasks...</p>
      </section>
    `;

    let users = [];
    let tasks = [];

    try {
      const tasksQuery = canAssign
        ? collection(db, "dailyTasks")
        : query(collection(db, "dailyTasks"), where("assignedToUid", "==", user.uid));

      const [usersSnap, tasksSnap] = await Promise.all([
        canAssign ? getDocs(collection(db, "users")).catch(() => ({ docs: [] })) : Promise.resolve({ docs: [] }),
        getDocs(tasksQuery)
      ]);

      users = usersSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((u) => (u.status || "active") !== "disabled");
      tasks = tasksSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (err) {
      container.innerHTML = `
        <section class="glass-card p-24">
          <h3>Daily Tasks Unavailable</h3>
          <p class="text-danger mt-8">${escapeHtml(err?.message || "Could not load tasks.")}</p>
        </section>
      `;
      return;
    }

    const nameMap = new Map(users.map((u) => [u.id, u.fullName || u.email || u.id]));
    if (!nameMap.has(user.uid)) {
      nameMap.set(user.uid, profile?.fullName || user.email || user.uid);
    }

    const dateTasks = tasks.filter((t) => {
      if (!selectedDate) return true;
      return String(t.taskDate || "") === selectedDate || (t.status !== "done" && String(t.taskDate || "") < selectedDate);
    });

    const enriched = dateTasks.map((t) => ({
      ...t,
      bucket: computeBucket(t, todayKey)
    }));

    const counts = {
      pending: enriched.filter((t) => t.bucket === "pending").length,
      in_progress: enriched.filter((t) => t.bucket === "in_progress").length,
      upcoming: enriched.filter((t) => t.bucket === "upcoming").length,
      done: enriched.filter((t) => t.bucket === "done").length
    };

    const visibleTasks = enriched.filter((t) => {
      const okBucket = bucketFilter === "all" || t.bucket === bucketFilter;
      const okEmp = !canAssign || employeeFilter === "ALL" || t.assignedToUid === employeeFilter;
      return okBucket && okEmp;
    });

    const empOptions = users
      .map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.fullName || u.email || u.id)}</option>`)
      .join("");

    const empFilterOptions = users
      .map((u) => `<option value="${escapeHtml(u.id)}" ${employeeFilter === u.id ? "selected" : ""}>${escapeHtml(u.fullName || u.email || u.id)}</option>`)
      .join("");

    container.innerHTML = `
      <div id="dtNotice" style="display:none;padding:12px 16px;border-radius:12px;border:1px solid #99f6e4;font-size:13px;font-weight:600;margin-bottom:16px;"></div>

      <section class="stats-grid">
        <article class="glass-card stat-card">
          <div class="stat-label">Pending</div>
          <div class="stat-value">${counts.pending}</div>
          <div class="stat-meta">Needs start / action</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">In Progress</div>
          <div class="stat-value">${counts.in_progress}</div>
          <div class="stat-meta">Started by employee</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Upcoming</div>
          <div class="stat-value">${counts.upcoming}</div>
          <div class="stat-meta">Scheduled future tasks</div>
        </article>
        <article class="glass-card stat-card">
          <div class="stat-label">Done</div>
          <div class="stat-value">${counts.done}</div>
          <div class="stat-meta">Completed tasks</div>
        </article>
      </section>

      ${
        canAssign
          ? `
            <section class="glass-card p-24 mt-20">
              <div class="section-header">
                <h3>Assign Daily Task (Admin / Management Only)</h3>
                <select id="dtEmpFilter" class="input-field input-sm" style="width:auto;">
                  <option value="ALL">All Employees</option>
                  ${empFilterOptions}
                </select>
              </div>
              <form id="dtAssignForm" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-top:14px;">
                <select name="assignedToUid" class="input-field" required>
                  <option value="">Select Employee...</option>
                  ${empOptions}
                </select>
                <input name="title" class="input-field" placeholder="Task title (e.g. Follow up 10 leads)" required />
                <input name="taskDate" type="date" class="input-field" value="${escapeHtml(selectedDate || todayKey)}" required />
                <select name="priority" class="input-field">
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
                <input name="details" class="input-field" placeholder="Instructions / reference link" style="grid-column:span 2;" />
                <button type="submit" class="btn-primary">+ Assign Task</button>
              </form>
            </section>
          `
          : `
            <section class="glass-card p-20 mt-20">
              <h3 style="margin:0;">My Daily Tasks</h3>
              <p class="muted-text small-text" style="margin:4px 0 0;">You can start or mark your assigned tasks done. Only Admin/Management can assign tasks.</p>
            </section>
          `
      }

      <section class="glass-card p-24 mt-20">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Task &amp; Details</th>
                ${canAssign ? "<th>Employee</th>" : ""}
                <th>Date</th>
                <th>Priority</th>
                <th>Bucket</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                visibleTasks.length === 0
                  ? `<tr><td colspan="${canAssign ? 6 : 5}" class="muted-text">No tasks in this view.</td></tr>`
                  : visibleTasks.map((t) => `
                      <tr data-task-id="${escapeHtml(t.id)}">
                        <td>
                          <div style="font-weight:700;">${escapeHtml(t.title || "-")}</div>
                          ${t.details ? `<div class="muted-text small-text">${escapeHtml(t.details)}</div>` : ""}
                          ${t.completionNote ? `<div class="small-text" style="color:#0f766e;">Note: ${escapeHtml(t.completionNote)}</div>` : ""}
                        </td>
                        ${canAssign ? `<td>${escapeHtml(nameMap.get(t.assignedToUid) || t.assignedToUid || "-")}</td>` : ""}
                        <td>${escapeHtml(t.taskDate || "-")}</td>
                        <td><span class="badge">${escapeHtml(t.priority || "normal")}</span></td>
                        <td><span class="badge status-${escapeHtml(t.bucket)}">${escapeHtml(t.bucket)}</span></td>
                        <td>
                          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                            <input class="input-field input-sm dt-note-input" placeholder="Note..." value="${escapeHtml(t.completionNote || "")}" style="width:120px;" />
                            ${
                              t.status !== "in_progress" && t.status !== "done"
                                ? `<button type="button" class="btn-ghost btn-sm dt-start-btn">Start</button>`
                                : ""
                            }
                            ${
                              t.status !== "done"
                                ? `<button type="button" class="btn-primary btn-sm dt-done-btn">Mark Done</button>`
                                : `<button type="button" class="btn-ghost btn-sm dt-reopen-btn">Reopen</button>`
                            }
                            ${canAssign ? `<button type="button" class="btn-ghost btn-sm dt-delete-btn">✕</button>` : ""}
                          </div>
                        </td>
                      </tr>
                    `).join("")
              }
            </tbody>
          </table>
        </div>
      </section>
    `;

    document.getElementById("dtEmpFilter")?.addEventListener("change", (e) => {
      employeeFilter = e.target.value;
      loadBoard();
    });

    document.getElementById("dtAssignForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!canAssign) return;
      const fd = new FormData(e.target);
      const assignedToUid = String(fd.get("assignedToUid") || "").trim();
      const title = String(fd.get("title") || "").trim();
      if (!assignedToUid || !title) return;

      try {
        const ref = await addDoc(collection(db, "dailyTasks"), {
          assignedToUid,
          assignedToName: nameMap.get(assignedToUid) || "",
          title,
          details: String(fd.get("details") || "").trim(),
          taskDate: String(fd.get("taskDate") || todayKey),
          priority: String(fd.get("priority") || "normal"),
          status: "pending",
          completionNote: "",
          assignedBy: user.uid,
          assignedByRole: role,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        await logActivity(user.uid, "daily_task.assign", "dailyTask", ref.id, { assignedToUid });
        e.target.reset();
        await loadBoard();
        showNotice("Daily task assigned.");
      } catch (err) {
        showNotice(err?.message || "Failed to assign task.", true);
      }
    });

    const updateStatus = async (row, nextStatus) => {
      const taskId = row?.dataset.taskId;
      if (!taskId) return;
      const note = String(row.querySelector(".dt-note-input")?.value || "").trim();
      try {
        await updateDoc(doc(db, "dailyTasks", taskId), {
          status: nextStatus,
          completionNote: note,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
          ...(nextStatus === "in_progress" ? { startedAt: serverTimestamp() } : {}),
          ...(nextStatus === "done" ? { completedAt: serverTimestamp() } : {})
        });
        await logActivity(user.uid, "daily_task.status", "dailyTask", taskId, { status: nextStatus });
        await loadBoard();
        showNotice(`Task marked as ${nextStatus}.`);
      } catch (err) {
        showNotice(err?.message || "Failed to update task.", true);
      }
    };

    container.querySelectorAll(".dt-start-btn").forEach((btn) => {
      btn.addEventListener("click", () => updateStatus(btn.closest("tr"), "in_progress"));
    });

    container.querySelectorAll(".dt-done-btn").forEach((btn) => {
      btn.addEventListener("click", () => updateStatus(btn.closest("tr"), "done"));
    });

    container.querySelectorAll(".dt-reopen-btn").forEach((btn) => {
      btn.addEventListener("click", () => updateStatus(btn.closest("tr"), "pending"));
    });

    container.querySelectorAll(".dt-delete-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!canAssign) return;
        const taskId = btn.closest("tr")?.dataset.taskId;
        if (!taskId) return;
        try {
          await deleteDoc(doc(db, "dailyTasks", taskId));
          await loadBoard();
          showNotice("Task deleted.");
        } catch (err) {
          showNotice(err?.message || "Failed to delete task.", true);
        }
      });
    });
  };

  if (!shellBound) {
    shellBound = true;
    document.getElementById("dtDateFilter")?.addEventListener("change", (e) => {
      selectedDate = e.target.value;
      loadBoard();
    });
    document.getElementById("dtBucketFilter")?.addEventListener("change", (e) => {
      bucketFilter = e.target.value;
      loadBoard();
    });
    document.getElementById("dtRefreshBtn")?.addEventListener("click", loadBoard);
  }

  await loadBoard();
}
