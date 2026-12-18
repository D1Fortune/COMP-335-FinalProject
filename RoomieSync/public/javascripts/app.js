const $ = id => document.getElementById(id);
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const message = (text, type="error") => { if ($("message")) { $("message").textContent=text; $("message").className="message "+type; } };
async function api(url, options={}) {
  const res = await fetch(url, { ...options, headers: { ...(options.body ? {"Content-Type":"application/json"} : {}), ...(options.headers||{}) } });
  const data = await res.json().catch(()=>({}));
  if (res.status===401) { location.href="/login"; throw new Error("Please sign in."); }
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}
const post = (url, body) => api(url,{method:"POST",body:JSON.stringify(body)});
const patch = (url, body={}) => api(url,{method:"PATCH",body:JSON.stringify(body)});
const del = url => api(url,{method:"DELETE"});
async function current() { return api("/api/me"); }
async function setupNav() {
  if ($("logout")) $("logout").onclick = async () => { await post("/api/logout",{}); location.href="/login"; };
}
function statusPill(status) { return `<span class="status ${status}">${status}</span>`; }
function taskCard(t, me) {
  const mine = Number(t.assigned_to)===Number(me);
  const creator = Number(t.created_by)===Number(me);
  let actions = "";
  if (mine && !creator && t.status==="pending") actions = `<button class="icon-action accept" data-action="accept" data-id="${t.id}" title="Accept task">✓</button><button class="icon-action reject" data-action="dispute" data-id="${t.id}" title="Dispute task">✕</button>`;
  if (mine && t.status==="accepted") actions = `<button class="secondary small" data-action="done" data-id="${t.id}">Mark done</button>`;
  if (creator && t.status==="disputed") actions = `<button class="secondary small" data-action="resolve" data-id="${t.id}">Resolve dispute</button>`;
  if (creator) actions += `<button class="text-button danger" data-action="remove" data-id="${t.id}">Remove</button>`;
  return `<article class="task-card"><div class="task-main"><div class="task-title-row"><h3>${escapeHtml(t.title)}</h3>${statusPill(t.status)}</div><p class="task-meta">Assigned to <strong>${escapeHtml(t.assignee_name || (mine?"you":"roommate"))}</strong> · Created by ${escapeHtml(t.creator_name || (creator?"you":"roommate"))}${t.due_date ? " · Due "+escapeHtml(String(t.due_date).slice(0,10)) : ""}${t.event_name ? " · "+escapeHtml(t.event_name) : ""}</p>${t.status==="disputed" ? `<div class="dispute-detail"><strong>Reason:</strong> ${escapeHtml(t.dispute_reason)}${t.dispute_note?`<br>${escapeHtml(t.dispute_note)}`:""}</div>`:""}</div><div class="task-actions">${actions}</div></article>`;
}
async function handleTaskAction(e) {
  const b=e.target.closest("[data-action]"); if(!b) return;
  const id=b.dataset.id, action=b.dataset.action;
  try {
    if(action==="accept") await patch(`/api/tasks/${id}/accept`);
    if(action==="done") await patch(`/api/tasks/${id}/done`);
    if(action==="dispute") { location.href=`/dispute/${id}`; return; }
    if(action==="remove") { if(!confirm("Remove this task?")) return; await del(`/api/tasks/${id}`); }
    if(action==="resolve") { await resolveTask(id); }
    location.reload();
  } catch(err) { message(err.message); }
}
async function resolveTask(id) {
  const choice=prompt("Resolve dispute: type 'reassign', 'reschedule', or 'delete'.");
  if(!choice) return;
  if(choice==="delete") { await patch(`/api/tasks/${id}/resolve`,{action:"delete"}); return; }
  if(choice==="reassign") {
    const {roommates,user}=await current();
    const other=roommates.find(r=>Number(r.id)!==Number(user.id));
    const to=prompt(`Enter assignee user ID (${roommates.map(r=>`${r.preferred_name}: ${r.id}`).join(", ")}):`,other?other.id:user.id);
    if(!to) return;
    await patch(`/api/tasks/${id}/resolve`,{action:"reassign",assigned_to:Number(to)});
    return;
  }
  if(choice==="reschedule") {
    const date=prompt("Enter new due date (YYYY-MM-DD):");
    if(!date) return;
    await patch(`/api/tasks/${id}/resolve`,{action:"reschedule",due_date:date});
    return;
  }
  alert("Please enter reassign, reschedule, or delete.");
}
async function loadDashboard() {
  if (!$("taskList")) return;
  const [{user,roommates},{tasks,currentUserId}]=await Promise.all([current(),api("/api/tasks")]);
  $("welcome").textContent=`Welcome, ${user.preferred_name}. Here's what's happening at home.`;
  $("household").innerHTML=`<span>Household join code</span><strong>${escapeHtml(user.join_code)}</strong><small>Share this code with your roommate to join your household.</small>`;
  let filter="all";
  const draw=()=>{
    const status=$("statusFilter").value;
    const visible=tasks.filter(t=>(filter==="all" || (filter==="mine"?Number(t.assigned_to)===Number(currentUserId):Number(t.assigned_to)!==Number(currentUserId))) && (status==="all"||t.status===status));
    $("taskList").innerHTML=visible.length?visible.map(t=>taskCard(t,currentUserId)).join(""):`<div class="empty-state"><h3>Nothing here yet</h3><p>Create a task to get your household organized.</p><a class="primary" href="/new-task">Create a task</a></div>`;
  };
  document.querySelectorAll(".filter").forEach(b=>b.onclick=()=>{document.querySelectorAll(".filter").forEach(x=>x.classList.remove("active"));b.classList.add("active");filter=b.dataset.filter;draw();});
  $("statusFilter").onchange=draw; $("taskList").onclick=handleTaskAction; draw();
}
async function fillAssignees(selectId) {
  const {user,roommates}=await current();
  $(selectId).innerHTML=roommates.map(r=>`<option value="${r.id}">${escapeHtml(r.preferred_name)}${Number(r.id)===Number(user.id)?" (You)":""}</option>`).join("");
}
async function loadTaskForm() {
  if(!$("taskForm")) return;
  await fillAssignees("assigned_to");
  const {events}=await api("/api/events");
  $("event_id").innerHTML='<option value="">No event</option>'+events.map(e=>`<option value="${e.id}">${escapeHtml(e.name)}</option>`).join("");
  $("taskForm").onsubmit=async e=>{
    e.preventDefault();
    try { await post("/api/tasks",{title:$("title").value,due_date:$("due_date").value,assigned_to:Number($("assigned_to").value),event_id:$("event_id").value||null}); location.href="/dashboard"; }
    catch(err){message(err.message);}
  };
}
async function loadEvents() {
  if(!$("eventList")) return;
  const {events}=await api("/api/events");
  $("eventList").innerHTML=events.length?events.map(e=>`<a class="event-card" href="/event/${e.id}"><div class="event-date">${e.event_date?new Date(e.event_date).toLocaleDateString(undefined,{month:"short",day:"numeric"}):"DATE TBD"}</div><div><h2>${escapeHtml(e.name)}</h2><p>${e.task_count} preparation task${e.task_count===1?"":"s"}</p></div><span class="arrow">→</span></a>`).join(""):`<div class="empty-state"><h3>No events planned</h3><p>Create an event and add preparation tasks for both roommates.</p><a class="primary" href="/new-event">Create an event</a></div>`;
}
function addPrepRow() {
  const row=document.createElement("div"); row.className="prep-row";
  row.innerHTML=`<input class="prep-title" placeholder="e.g. Clean living room" required><input class="prep-date" type="date" aria-label="Task due date"><select class="prep-assignee" aria-label="Assign to"></select><button type="button" class="text-button danger remove-prep">Remove</button>`;
  $("prepRows").appendChild(row);
  fillAssigneesFor(row.querySelector("select"));
  row.querySelector(".remove-prep").onclick=()=>row.remove();
}
async function fillAssigneesFor(select) {
  const {user,roommates}=await current();
  select.innerHTML=roommates.map(r=>`<option value="${r.id}">${escapeHtml(r.preferred_name)}${Number(r.id)===Number(user.id)?" (You)":""}</option>`).join("");
}
async function loadNewEvent() {
  if(!$("eventForm")) return;
  $("addPrep").onclick=addPrepRow;
  $("eventForm").onsubmit=async e=>{
    e.preventDefault();
    const prep_tasks=[...document.querySelectorAll(".prep-row")].map(r=>({title:r.querySelector(".prep-title").value,due_date:r.querySelector(".prep-date").value,assigned_to:Number(r.querySelector(".prep-assignee").value)}));
    try { await post("/api/events",{name:$("event_name").value,event_date:$("event_date").value,prep_tasks}); location.href="/events"; }
    catch(err){message(err.message);}
  };
}
async function loadEventDetail() {
  if(!$("eventTasks")) return;
  const id=location.pathname.split("/").pop();
  const {event,tasks,currentUserId}=await api(`/api/events/${id}`);
  $("eventHeading").innerHTML=`<div><p class="eyebrow">HOUSEHOLD EVENT</p><h1>${escapeHtml(event.name)}</h1><p class="muted">${event.event_date?new Date(event.event_date).toLocaleDateString():"Date to be determined"}</p></div>${Number(event.created_by)===Number(currentUserId)?`<button class="text-button danger" id="deleteEvent">Delete event</button>`:""}`;
  if($("deleteEvent")) $("deleteEvent").onclick=async()=>{
    if(!confirm("Delete this event and all of its preparation tasks?")) return;
    try{await del(`/api/events/${id}`);location.href="/events";}
    catch(err){message(err.message);}
  };
  $("eventTasks").innerHTML=tasks.length?tasks.map(t=>taskCard(t,currentUserId)).join(""):`<div class="empty-state compact">No prep tasks yet. Add the first one.</div>`;
  $("eventTasks").onclick=handleTaskAction;
  $("addEventTask").onclick=async()=>{
    const {user,roommates}=await current();
    const title=prompt("What needs to be done for this event?"); if(!title)return;
    const assignee=prompt(`Assign to a roommate. User IDs: ${roommates.map(r=>`${r.preferred_name} (${r.id})`).join(", ")}`,String(user.id));
    if(!assignee)return;
    try{await post(`/api/events/${id}/tasks`,{title,assigned_to:Number(assignee)});location.reload();}
    catch(err){message(err.message);}
  };
}
async function loadDispute() {
  if(!$("disputeForm")) return;
  const id=location.pathname.split("/").pop();
  const {tasks,currentUserId}=await api("/api/tasks");
  const task=tasks.find(t=>String(t.id)===id);
  if(!task) {message("Task not found.");$("disputeForm").remove();return;}
  if(Number(task.assigned_to)!==Number(currentUserId)||Number(task.created_by)===Number(currentUserId)||task.status!=="pending"){
    message("You cannot dispute this task.");$("disputeForm").remove();return;
  }
  $("backLink").href=task.event_id?`/event/${task.event_id}`:"/dashboard";
  $("disputeForm").onsubmit=async e=>{
    e.preventDefault();
    const reason=document.querySelector('input[name="reason"]:checked')?.value;
    try{await patch(`/api/tasks/${id}/dispute`,{reason,note:$("note").value});location.href=task.event_id?`/event/${task.event_id}`:"/dashboard";}
    catch(err){message(err.message);}
  };
}
(async()=>{
  await setupNav();
  try { await loadDashboard(); await loadTaskForm(); await loadEvents(); await loadNewEvent(); await loadEventDetail(); await loadDispute(); }
  catch(err){ if($("message"))message(err.message); else console.error(err); }
})();