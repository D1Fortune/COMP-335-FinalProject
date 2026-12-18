const express = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");

module.exports = function(pool) {
  const router = express.Router();

  const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const requireAuth = (req, res, next) => {
    if (!req.session.userId) return res.status(401).json({ error: "Please sign in first." });
    next();
  };
  const getUser = async id => {
    const { rows } = await pool.query(
      `SELECT u.id, u.full_name, u.preferred_name, u.username, u.household_id,
              h.join_code
       FROM users u JOIN households h ON h.id = u.household_id WHERE u.id = $1`, [id]);
    return rows[0];
  };
  const householdUser = async (userId, householdId) => {
    const { rows } = await pool.query(
      "SELECT id FROM users WHERE id=$1 AND household_id=$2", [userId, householdId]);
    return rows.length > 0;
  };
  const makeJoinCode = () => crypto.randomBytes(4).toString("hex").toUpperCase();

  router.post("/signup", asyncRoute(async (req, res) => {
    const { fullname, prefer, username, password, household_action, join_code } = req.body;
    if (![fullname, prefer, username, password].every(v => typeof v === "string" && v.trim())) {
      return res.status(400).json({ error: "Please complete every required field." });
    }
    if (password.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters." });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query("SELECT id FROM users WHERE LOWER(username)=LOWER($1)", [username.trim()]);
      if (existing.rowCount) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "That username or email is already registered." });
      }
      let householdId;
      if (household_action === "join") {
        const h = await client.query("SELECT id FROM households WHERE UPPER(join_code)=UPPER($1)", [(join_code || "").trim()]);
        if (!h.rowCount) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "That household join code was not found." });
        }
        householdId = h.rows[0].id;
        const count = await client.query("SELECT COUNT(*)::int AS count FROM users WHERE household_id=$1", [householdId]);
        if (count.rows[0].count >= 2) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "This household already has two members." });
        }
      } else {
        const h = await client.query("INSERT INTO households (join_code) VALUES ($1) RETURNING id", [makeJoinCode()]);
        householdId = h.rows[0].id;
      }
      const hash = await bcrypt.hash(password, 12);
      const u = await client.query(
        `INSERT INTO users (full_name, preferred_name, username, password_hash, household_id)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [fullname.trim(), prefer.trim(), username.trim(), hash, householdId]);
      await client.query("COMMIT");
      req.session.userId = u.rows[0].id;
      const user = await getUser(req.session.userId);
      res.status(201).json({ user });
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally { client.release(); }
  }));

  router.post("/login", asyncRoute(async (req, res) => {
    const { username, password } = req.body;
    const result = await pool.query("SELECT id,password_hash FROM users WHERE LOWER(username)=LOWER($1)", [(username || "").trim()]);
    if (!result.rowCount || !(await bcrypt.compare(password || "", result.rows[0].password_hash))) {
      return res.status(401).json({ error: "Incorrect username or password." });
    }
    req.session.userId = result.rows[0].id;
    res.json({ user: await getUser(req.session.userId) });
  }));

  router.post("/logout", requireAuth, (req, res) => req.session.destroy(() => res.json({ ok: true })));

  router.get("/me", requireAuth, asyncRoute(async (req, res) => {
    const user = await getUser(req.session.userId);
    const roommates = await pool.query(
      "SELECT id, full_name, preferred_name, username FROM users WHERE household_id=$1 ORDER BY id",
      [user.household_id]);
    res.json({ user, roommates: roommates.rows });
  }));

  router.get("/tasks", requireAuth, asyncRoute(async (req, res) => {
    const me = await getUser(req.session.userId);
    const { rows } = await pool.query(
      `SELECT t.*, creator.preferred_name AS creator_name, assignee.preferred_name AS assignee_name,
              creator.id AS creator_id, assignee.id AS assignee_id,
              e.name AS event_name
       FROM tasks t
       JOIN users creator ON creator.id=t.created_by
       JOIN users assignee ON assignee.id=t.assigned_to
       LEFT JOIN events e ON e.id=t.event_id
       WHERE t.household_id=$1
       ORDER BY CASE t.status WHEN 'disputed' THEN 0 WHEN 'pending' THEN 1 WHEN 'accepted' THEN 2 ELSE 3 END,
                t.due_date NULLS LAST, t.created_at DESC`, [me.household_id]);
    res.json({ tasks: rows, currentUserId: me.id });
  }));

  router.post("/tasks", requireAuth, asyncRoute(async (req, res) => {
    const me = await getUser(req.session.userId);
    const { title, due_date, assigned_to, event_id } = req.body;
    if (!title || !title.trim() || !assigned_to) return res.status(400).json({ error: "Task title and assignee are required." });
    if (!(await householdUser(assigned_to, me.household_id))) return res.status(403).json({ error: "You can only assign tasks within your household." });
    if (event_id && !(await pool.query("SELECT id FROM events WHERE id=$1 AND household_id=$2", [event_id, me.household_id])).rowCount)
      return res.status(404).json({ error: "Event not found in your household." });
    const result = await pool.query(
      `INSERT INTO tasks (household_id,title,due_date,created_by,assigned_to,event_id,status)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [me.household_id, title.trim(), due_date || null, me.id, assigned_to, event_id || null,
       Number(assigned_to) === me.id ? 'accepted' : 'pending']);
    res.status(201).json({ task: result.rows[0] });
  }));

  router.patch("/tasks/:id/accept", requireAuth, asyncRoute(async (req, res) => {
    const me = await getUser(req.session.userId);
    const result = await pool.query(
      `UPDATE tasks SET status='accepted', dispute_reason=NULL, dispute_note=NULL, updated_at=NOW()
       WHERE id=$1 AND household_id=$2 AND assigned_to=$3 AND created_by<>$3 AND status='pending'
       RETURNING *`, [req.params.id, me.household_id, me.id]);
    if (!result.rowCount) return res.status(403).json({ error: "Only the assigned roommate can accept a pending task assigned by someone else." });
    res.json({ task: result.rows[0] });
  }));

  router.patch("/tasks/:id/done", requireAuth, asyncRoute(async (req, res) => {
    const me = await getUser(req.session.userId);
    const result = await pool.query(
      `UPDATE tasks SET status='done', updated_at=NOW()
       WHERE id=$1 AND household_id=$2 AND assigned_to=$3 AND status='accepted' RETURNING *`,
      [req.params.id, me.household_id, me.id]);
    if (!result.rowCount) return res.status(403).json({ error: "Only the assignee can complete an accepted task." });
    res.json({ task: result.rows[0] });
  }));

  router.patch("/tasks/:id/dispute", requireAuth, asyncRoute(async (req, res) => {
    const me = await getUser(req.session.userId);
    const { reason, note } = req.body;
    const allowed = ["I don't have the supplies or resources right now.", "I have a scheduling conflict.", "I need help or clarification before I can do this."];
    if (!allowed.includes(reason)) return res.status(400).json({ error: "Choose one of the suggested reasons." });
    const result = await pool.query(
      `UPDATE tasks SET status='disputed', dispute_reason=$1, dispute_note=$2, updated_at=NOW()
       WHERE id=$3 AND household_id=$4 AND assigned_to=$5 AND created_by<>$5 AND status='pending'
       RETURNING *`, [reason, (note || "").trim() || null, req.params.id, me.household_id, me.id]);
    if (!result.rowCount) return res.status(403).json({ error: "Only the assigned roommate can dispute a pending task assigned by someone else." });
    res.json({ task: result.rows[0] });
  }));

  router.patch("/tasks/:id/resolve", requireAuth, asyncRoute(async (req, res) => {
    const me = await getUser(req.session.userId);
    const { action, assigned_to, due_date } = req.body;
    const existing = await pool.query("SELECT * FROM tasks WHERE id=$1 AND household_id=$2", [req.params.id, me.household_id]);
    if (!existing.rowCount) return res.status(404).json({ error: "Task not found." });
    const task = existing.rows[0];
    if (task.created_by !== me.id || task.status !== "disputed") return res.status(403).json({ error: "Only the task creator can resolve a dispute." });
    if (action === "delete") {
      await pool.query("DELETE FROM tasks WHERE id=$1", [task.id]);
      return res.json({ ok: true });
    }
    if (action === "reassign" && !(await householdUser(assigned_to, me.household_id)))
      return res.status(400).json({ error: "Choose someone in your household." });
    if (!["reassign", "reschedule"].includes(action)) return res.status(400).json({ error: "Unknown resolution action." });
    const updated = await pool.query(
      `UPDATE tasks SET assigned_to=CASE WHEN $1='reassign' THEN $2 ELSE assigned_to END,
        due_date=CASE WHEN $1='reschedule' THEN $3 ELSE due_date END,
        status='pending', dispute_reason=NULL, dispute_note=NULL, updated_at=NOW()
       WHERE id=$4 RETURNING *`,
      [action, assigned_to || task.assigned_to, due_date || null, task.id]);
    res.json({ task: updated.rows[0] });
  }));

  router.delete("/tasks/:id", requireAuth, asyncRoute(async (req, res) => {
    const me = await getUser(req.session.userId);
    const result = await pool.query("DELETE FROM tasks WHERE id=$1 AND household_id=$2 AND created_by=$3 RETURNING id",
      [req.params.id, me.household_id, me.id]);
    if (!result.rowCount) return res.status(403).json({ error: "Only the task creator can remove a task." });
    res.json({ ok: true });
  }));

  router.get("/events", requireAuth, asyncRoute(async (req, res) => {
    const me = await getUser(req.session.userId);
    const { rows } = await pool.query(
      `SELECT e.*, COUNT(t.id)::int AS task_count
       FROM events e LEFT JOIN tasks t ON t.event_id=e.id
       WHERE e.household_id=$1 GROUP BY e.id ORDER BY e.event_date NULLS LAST,e.created_at DESC`,
      [me.household_id]);
    res.json({ events: rows });
  }));

  router.post("/events", requireAuth, asyncRoute(async (req, res) => {
    const me = await getUser(req.session.userId);
    const { name, event_date, prep_tasks } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: "Event name is required." });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const event = await client.query(
        "INSERT INTO events (household_id,name,event_date,created_by) VALUES ($1,$2,$3,$4) RETURNING *",
        [me.household_id, name.trim(), event_date || null, me.id]);
      for (const item of (Array.isArray(prep_tasks) ? prep_tasks : []).filter(x => x && x.title && x.title.trim())) {
        const assignee = item.assigned_to || me.id;
        if (!(await client.query("SELECT id FROM users WHERE id=$1 AND household_id=$2", [assignee, me.household_id])).rowCount)
          throw new Error("An event task assignee is not in this household.");
        await client.query(
          `INSERT INTO tasks (household_id,title,due_date,created_by,assigned_to,event_id,status)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [me.household_id, item.title.trim(), item.due_date || event_date || null, me.id, assignee, event.rows[0].id,
           Number(assignee) === me.id ? 'accepted' : 'pending']);
      }
      await client.query("COMMIT");
      res.status(201).json({ event: event.rows[0] });
    } catch (e) { await client.query("ROLLBACK"); throw e; }
    finally { client.release(); }
  }));

  router.get("/events/:id", requireAuth, asyncRoute(async (req, res) => {
    const me = await getUser(req.session.userId);
    const event = await pool.query("SELECT * FROM events WHERE id=$1 AND household_id=$2", [req.params.id, me.household_id]);
    if (!event.rowCount) return res.status(404).json({ error: "Event not found." });
    const tasks = await pool.query(
      `SELECT t.*, c.preferred_name AS creator_name, a.preferred_name AS assignee_name,
              c.id AS creator_id, a.id AS assignee_id, e.name AS event_name
       FROM tasks t JOIN users c ON c.id=t.created_by JOIN users a ON a.id=t.assigned_to
       JOIN events e ON e.id=t.event_id
       WHERE t.event_id=$1 AND t.household_id=$2 ORDER BY t.due_date NULLS LAST,t.created_at DESC`,
      [req.params.id, me.household_id]);
    res.json({ event: event.rows[0], tasks: tasks.rows, currentUserId: me.id });
  }));

  router.delete("/events/:id", requireAuth, asyncRoute(async (req, res) => {
    const me = await getUser(req.session.userId);
    const result = await pool.query(
      "DELETE FROM events WHERE id=$1 AND household_id=$2 AND created_by=$3 RETURNING id",
      [req.params.id, me.household_id, me.id]);
    if (!result.rowCount) return res.status(403).json({ error: "Only the person who created this event can delete it." });
    res.json({ ok: true });
  }));

  router.post("/events/:id/tasks", requireAuth, asyncRoute(async (req, res) => {
    const me = await getUser(req.session.userId);
    const { title, due_date, assigned_to } = req.body;
    const event = await pool.query("SELECT id FROM events WHERE id=$1 AND household_id=$2", [req.params.id, me.household_id]);
    if (!event.rowCount) return res.status(404).json({ error: "Event not found." });
    if (!title || !title.trim() || !(await householdUser(assigned_to || me.id, me.household_id)))
      return res.status(400).json({ error: "A valid task title and household assignee are required." });
    const result = await pool.query(
      `INSERT INTO tasks (household_id,title,due_date,created_by,assigned_to,event_id,status)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [me.household_id, title.trim(), due_date || null, me.id, assigned_to || me.id, req.params.id,
       Number(assigned_to || me.id) === me.id ? 'accepted' : 'pending']);
    res.status(201).json({ task: result.rows[0] });
  }));

  return router;
};
