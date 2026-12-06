const $ = (id) => document.getElementById(id);

let mode = "login"; // or "register"

function setMode(newMode) {
  mode = newMode;
  $("tabLogin").classList.toggle("active", mode === "login");
  $("tabRegister").classList.toggle("active", mode === "register");
  $("submitBtn").textContent = mode === "login" ? "Login" : "Create account";
  $("password").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("error").hidden = true;
}

$("tabLogin").addEventListener("click", function () { setMode("login"); });
$("tabRegister").addEventListener("click", function () { setMode("register"); });

$("authForm").addEventListener("submit", async function (e) {
  e.preventDefault();
  $("error").hidden = true;

  try {
    const res = await fetch(mode === "login" ? "/api/login" : "/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        username: $("username").value,
        password: $("password").value
      })
    });
    const data = await res.json();

    if (data.error) {
      $("error").textContent = data.error;
      $("error").hidden = false;
      return;
    }
    window.location.href = "index.html";
  } catch (err) {
    $("error").textContent = "Could not connect to the server.";
    $("error").hidden = false;
  }
});

// Already logged in? Go to the main page.
fetch("/api/me")
  .then(function (r) { return r.json(); })
  .then(function (me) { if (me.loggedIn) window.location.href = "index.html"; })
  .catch(function () {});
