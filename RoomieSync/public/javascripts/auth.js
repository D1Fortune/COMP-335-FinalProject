const showMessage = (text, type="error") => {
  const el = document.getElementById("message");
  if (el) { el.textContent = text; el.className = "message " + type; }
};
const jsonPost = async (url, data) => {
  const r = await fetch(url, { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data) });
  const body = await r.json().catch(()=>({}));
  if (!r.ok) throw new Error(body.error || "Request failed.");
  return body;
};
const show = document.getElementById("showPassword");
if (show) show.addEventListener("change", () => {
  document.getElementById("password").type = show.checked ? "text" : "password";
});
document.querySelectorAll('input[name="household_action"]').forEach(r => r.addEventListener("change", () => {
  const join = document.querySelector('input[name="household_action"]:checked').value === "join";
  document.getElementById("joinCodeWrap").classList.toggle("hidden", !join);
  document.getElementById("join_code").required = join;
}));
const signup = document.getElementById("signupForm");
if (signup) signup.addEventListener("submit", async e => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(signup).entries());
  try { await jsonPost("/api/signup", data); location.href="/dashboard"; }
  catch(err) { showMessage(err.message); }
});
const login = document.getElementById("loginForm");
if (login) login.addEventListener("submit", async e => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(login).entries());
  try { await jsonPost("/api/login", data); location.href="/dashboard"; }
  catch(err) { showMessage(err.message); }
});
