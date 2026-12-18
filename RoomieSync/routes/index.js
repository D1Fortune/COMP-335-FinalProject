const express = require("express");
const path = require("path");
const router = express.Router();
const page = name => path.join(__dirname, "..", "public", name);

router.get("/", (req, res) => res.sendFile(page(req.session.userId ? "dashboard.html" : "login.html")));
router.get("/login", (req, res) => res.sendFile(page("login.html")));
router.get("/signup", (req, res) => res.sendFile(page("signup.html")));
router.get("/dashboard", (req, res) => res.sendFile(page("dashboard.html")));
router.get("/new-task", (req, res) => res.sendFile(page("newTask.html")));
router.get("/events", (req, res) => res.sendFile(page("events.html")));
router.get("/new-event", (req, res) => res.sendFile(page("newEvent.html")));
router.get("/event/:id", (req, res) => res.sendFile(page("event.html")));
router.get("/dispute/:id", (req, res) => res.sendFile(page("dispute.html")));
module.exports = router;
