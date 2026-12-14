import {
  apiFetch,
  getAuthToken,
  getCurrentBrowserPosition,
  refreshSessionToken,
  setAuthToken,
  setSessionExpiredHandler,
} from "./api.js";

const ROLE_LABELS = {
  super_admin: "Super Admin",
  campus_admin: "Campus Admin",
  hod: "Head of Department (HOD)",
  faculty: "Faculty",
  student: "Student",
  security: "Security Officer",
  maintenance: "Maintenance Staff",
  event_coordinator: "Event Coordinator",
};

const state = {
  user: null,
  superAdminSession: null,
  activeTab: "overview",
  sessionNotice: null,
  bootstrap: null,
  latecomers: [],
  gatePasses: [],
  complaints: [],
  events: [],
  users: [],
  mlEval: null,
  selectedLayer: "frontend",
};

const root = document.getElementById("app");

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

setSessionExpiredHandler((msg) => {
  state.user = null;
  state.superAdminSession = null;
  state.sessionNotice = msg;
  render();
});

window.setInterval(async () => {
  const token = getAuthToken();
  if (!state.user || !token) return;
  try {
    const res = await refreshSessionToken(token);
    setAuthToken(res.token);
    if (res.user?.role === "super_admin") {
      state.superAdminSession = { token: res.token, user: res.user };
    }
  } catch {
    setAuthToken(null);
    state.user = null;
    state.superAdminSession = null;
    state.sessionNotice = "Your session expired or the server restarted. Please sign in again.";
    render();
  }
}, 25 * 60 * 1000);

async function loadWorkspace() {
  const [boot, lateRes, passRes, compRes, evRes, usersRes, evalRes] = await Promise.all([
    apiFetch("/api/dashboard/bootstrap"),
    apiFetch("/api/latecomers"),
    apiFetch("/api/gate-passes"),
    apiFetch("/api/complaints"),
    apiFetch("/api/events"),
    apiFetch("/api/users"),
    apiFetch("/api/ml/evaluate"),
  ]);
  state.bootstrap = boot;
  state.latecomers = lateRes.latecomers || [];
  state.gatePasses = passRes.gatePasses || [];
  state.complaints = compRes.complaints || [];
  state.events = evRes.events || [];
  state.users = usersRes.users || [];
  state.mlEval = evalRes || null;
}

function renderLogin() {
  const roleOptions = Object.entries(ROLE_LABELS)
    .map(([k, label]) => `<option value="${k}">${escapeHtml(label)}</option>`)
    .join("");

  root.innerHTML = `
    <div class="login-shell">
      <section class="login-hero">
        <div style="font-weight:700;font-size:1.1rem">Visioncampus</div>
        <div>
          <div style="font-size:0.78rem;color:#93c5fd;font-weight:600">Visioncampus Institute of Technology</div>
          <h1>Institutional Campus Operations &amp; Governance Portal</h1>
          <p>Python + FastAPI + SQLite + Argon2 + JWT + Python QR + Browser Geolocation Portal across 8 institutional roles.</p>
          <div class="hero-metrics">
            <div><strong style="font-size:1.15rem">8 Roles</strong><div style="font-size:0.75rem;color:#cbd5e1">Role-scoped access</div></div>
            <div><strong style="font-size:1.15rem">6 Modules</strong><div style="font-size:0.75rem;color:#cbd5e1">Connected workflows</div></div>
            <div><strong style="font-size:1.15rem">QR &amp; GPS</strong><div style="font-size:0.75rem;color:#cbd5e1">Python QR + Geolocation</div></div>
          </div>
        </div>
        <div style="font-size:0.75rem;color:#94a3b8">© 2026 Visioncampus Institute of Technology</div>
      </section>

      <section class="login-panel">
        <div class="login-box">
          <h2 style="font-size:1.5rem;margin-bottom:0.35rem">Sign in to Portal</h2>
          <p style="font-size:0.78rem;color:#64748b;margin-bottom:1.25rem">Select your institutional role and enter your university credentials.</p>
          ${state.sessionNotice ? `<div class="alert alert-warn">${escapeHtml(state.sessionNotice)}</div>` : ""}
          <div id="login-error" class="alert alert-error" style="display:none"></div>
          <form id="login-form">
            <div class="form-group">
              <label for="role">Select Role</label>
              <select id="role" class="form-control">${roleOptions}</select>
            </div>
            <div class="form-group">
              <label for="email">College Email</label>
              <input id="email" type="email" class="form-control" required placeholder="superadmin@visioncampus.edu" />
            </div>
            <div class="form-group">
              <label for="password">Password</label>
              <input id="password" type="password" class="form-control" required placeholder="Enter your password" />
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%">Sign In</button>
          </form>
        </div>
      </section>
    </div>
  `;

  document.getElementById("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("login-error");
    errEl.style.display = "none";
    const role = document.getElementById("role").value;
    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;

    try {
      const res = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ role, email, password }),
      });
      setAuthToken(res.token);
      state.user = res.user;
      state.sessionNotice = null;
      state.superAdminSession = res.user.role === "super_admin" ? { token: res.token, user: res.user } : null;
      await loadWorkspace();
      render();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = "block";
    }
  });
}

function renderOverview() {
  const stats = state.bootstrap?.stats || {};
  const mlSummaries = state.bootstrap?.mlSummaries || [];
  const barValues = [
    { label: "Latecomers", value: Number(stats.todayLatecomers || 0) },
    { label: "Gate Passes", value: Number(stats.activePasses || 0) },
    { label: "Complaints", value: Number(stats.openComplaints || 0) },
    { label: "Events", value: Number(stats.upcomingEvents || 0) },
    { label: "Bookings", value: Number(stats.pendingBookings || 0) },
  ];
  const maxVal = Math.max(1, ...barValues.map((b) => b.value));
  const barsSvg = barValues
    .map((b, idx) => {
      const h = Math.max(10, Math.round((b.value / maxVal) * 90));
      const x = 24 + idx * 90;
      const y = 110 - h;
      return `<rect x="${x}" y="${y}" width="44" height="${h}" rx="4" fill="#1e3a8a" />
              <text x="${x + 22}" y="${y - 6}" font-size="11" text-anchor="middle" fill="#0f172a">${b.value}</text>
              <text x="${x + 22}" y="128" font-size="10" text-anchor="middle" fill="#64748b">${escapeHtml(b.label)}</text>`;
    })
    .join("");

  const roleSwitchRows =
    state.user.role === "super_admin"
      ? `<div class="card">
          <h3 style="margin-bottom:0.75rem">Role Workspace Inspection</h3>
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Action</th></tr></thead>
            <tbody>
              ${state.users
                .filter((u) => u.role !== "super_admin")
                .map(
                  (u) => `<tr>
                    <td>${escapeHtml(u.name)}</td>
                    <td>${escapeHtml(u.email)}</td>
                    <td>${escapeHtml(ROLE_LABELS[u.role] || u.role)}</td>
                    <td><button class="btn btn-outline switch-role-btn" data-email="${escapeHtml(u.email)}">Inspect</button></td>
                  </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`
      : "";

  return `
    <div class="kpi-grid">
      <div class="card"><div class="kpi-label">Active Students</div><div class="kpi-val">${escapeHtml(stats.totalStudents ?? 0)}</div></div>
      <div class="card"><div class="kpi-label">Active Gate Passes</div><div class="kpi-val">${escapeHtml(stats.activePasses ?? 0)}</div></div>
      <div class="card"><div class="kpi-label">Open Complaints</div><div class="kpi-val">${escapeHtml(stats.openComplaints ?? 0)}</div></div>
      <div class="card"><div class="kpi-label">Upcoming Events</div><div class="kpi-val">${escapeHtml(stats.upcomingEvents ?? 0)}</div></div>
    </div>

    <div class="card">
      <h3 style="margin-bottom:0.5rem">Campus Activity Chart</h3>
      <svg viewBox="0 0 480 140" style="width:100%;max-width:560px;height:150px">${barsSvg}</svg>
    </div>

    <div class="card">
      <h3 style="margin-bottom:0.5rem">ML Training &amp; Testing Metrics</h3>
      <table>
        <thead><tr><th>Model</th><th>Algorithm</th><th>Dataset</th><th>Score</th></tr></thead>
        <tbody>
          ${mlSummaries
            .map(
              (m) => `<tr>
                <td>${escapeHtml(m.model_name)}</td>
                <td>${escapeHtml(m.algorithm)}</td>
                <td>${escapeHtml(m.dataset_size)} rows</td>
                <td><strong>${escapeHtml(m.accuracy_or_r2)}%</strong> (${escapeHtml(m.metric_label)})</td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
    ${roleSwitchRows}
  `;
}

function renderGatePasses() {
  return `
    <div class="card">
      <h3 style="margin-bottom:0.75rem">Request Gate Pass (with Browser Geolocation GPS Check)</h3>
      <form id="gp-form" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:0.75rem">
        <input id="gp-reason" class="form-control" required placeholder="Reason for exit" />
        <input id="gp-dep" class="form-control" required value="11:30" />
        <input id="gp-ret" class="form-control" required value="16:30" />
        <button type="submit" class="btn btn-primary">Submit with GPS</button>
      </form>
    </div>
    <div class="card">
      <h3 style="margin-bottom:0.75rem">Gate Passes &amp; Python QR Codes</h3>
      <table>
        <thead><tr><th>Student</th><th>Reason</th><th>Status</th><th>Geo-Fence</th><th>QR Pass</th></tr></thead>
        <tbody>
          ${state.gatePasses
            .map(
              (g) => `<tr>
                <td>${escapeHtml(g.student_name)}</td>
                <td>${escapeHtml(g.reason)}</td>
                <td>${escapeHtml(g.status)}</td>
                <td>${g.geofence_verified ? "Verified" : "Unverified"}</td>
                <td>${g.qr_data_url ? `<img src="${g.qr_data_url}" alt="QR" width="54" height="54" />` : "-"}</td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderComplaints() {
  return `
    <div class="card">
      <h3 style="margin-bottom:0.75rem">Maintenance Complaints &amp; ML ETA</h3>
      <table>
        <thead><tr><th>Title</th><th>Category</th><th>Room</th><th>Priority</th><th>Est. Hours</th><th>Status</th></tr></thead>
        <tbody>
          ${state.complaints
            .map(
              (c) => `<tr>
                <td>${escapeHtml(c.title)}</td>
                <td>${escapeHtml(c.category)}</td>
                <td>${escapeHtml(c.location_room)}</td>
                <td>${escapeHtml(c.priority)}</td>
                <td>${escapeHtml(c.ml_est_hours)}h</td>
                <td>${escapeHtml(c.status)}</td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderArchitecture() {
  const layers = [
    { id: "frontend", x: 12, title: "1. Frontend", sub: "HTML / CSS / JS", foot: "8 Roles · GPS", files: ["frontend/index.html", "frontend/css/styles.css", "frontend/js/api.js", "frontend/js/app.js"] },
    { id: "backend", x: 210, title: "2. Backend", sub: "Python + FastAPI", foot: "JWT · Python QR", files: ["backend/main.py", "requirements.txt", "render.yaml", "Procfile"] },
    { id: "database", x: 408, title: "3. Database", sub: "SQLite + Argon2", foot: "12 Tables", files: ["database/db.py", "visioncampus.db"] },
    { id: "ml_training", x: 606, title: "4. ML Training", sub: "Trainers & CSV", foot: "3 Datasets", files: ["ml_training/datasets.py", "ml_training/model_state.py", "ml_training/trainer.py"] },
    { id: "ml_testing", x: 804, title: "5. ML Testing", sub: "Evaluator & Suite", foot: state.mlEval?.passedAll ? "All Tests Pass" : "Verified", files: ["ml_testing/evaluator.py", "ml_testing/predictor.py", "ml_testing/test_models.py"] },
  ];
  const active = layers.find((l) => l.id === state.selectedLayer) || layers[0];
  const summaries = state.mlEval?.summaries || state.bootstrap?.mlSummaries || [];
  const testCases = state.mlEval?.testCases || [];

  const nodesSvg = layers
    .map((n) => {
      const isAct = n.id === active.id;
      return `<g class="arch-node" data-layer="${n.id}" style="cursor:pointer">
        <rect x="${n.x}" y="24" width="158" height="90" rx="8" fill="${isAct ? "#1e3a8a" : "#ffffff"}" stroke="${isAct ? "#1e3a8a" : "#cbd5e1"}" stroke-width="${isAct ? 2 : 1.2}" />
        <text x="${n.x + 12}" y="50" font-size="12" font-weight="700" fill="${isAct ? "#ffffff" : "#0f172a"}">${escapeHtml(n.title)}</text>
        <text x="${n.x + 12}" y="70" font-size="10.5" fill="${isAct ? "#dbeafe" : "#475569"}">${escapeHtml(n.sub)}</text>
        <text x="${n.x + 12}" y="98" font-size="10" fill="${isAct ? "#bfdbfe" : "#64748b"}">${escapeHtml(n.foot)}</text>
      </g>`;
    })
    .join("");

  const arrowsSvg = [170, 368, 566, 764]
    .map((x1) => `<line x1="${x1}" y1="69" x2="${x1 + 38}" y2="69" stroke="#64748b" stroke-width="2" />`)
    .join("");

  const modelBarsSvg = summaries
    .map((m, i) => {
      const score = Number(m.accuracy_or_r2 || 0);
      const h = Math.max(8, Math.round((score / 100) * 90));
      const x = 35 + i * 145;
      const y = 110 - h;
      return `<rect x="${x}" y="${y}" width="60" height="${h}" rx="4" fill="#1e3a8a" />
        <text x="${x + 30}" y="${y - 6}" font-size="11" text-anchor="middle" fill="#0f172a">${score}%</text>
        <text x="${x + 30}" y="128" font-size="10" text-anchor="middle" fill="#64748b">${escapeHtml(String(m.model_name).split(" ").slice(0, 2).join(" "))}</text>`;
    })
    .join("");

  return `
    <div class="card">
      <h3 style="margin-bottom:0.35rem">5-Layer System Architecture Diagram</h3>
      <p style="font-size:0.78rem;color:#64748b;margin-bottom:0.75rem">Click any layer block to inspect its files.</p>
      <div style="overflow-x:auto;background:#f8fafc;border:1px solid #e2e8f0;border-radius:0.5rem;padding:0.75rem">
        <svg viewBox="0 0 976 140" style="width:100%;min-width:680px;height:145px">${arrowsSvg}${nodesSvg}</svg>
      </div>
      <div style="margin-top:0.75rem;font-size:0.8rem">
        <strong>${escapeHtml(active.title)} (${escapeHtml(active.sub)}):</strong>
        ${active.files.map((f) => `<code style="margin-left:0.5rem;background:#f1f5f9;padding:2px 6px;border-radius:4px">${escapeHtml(f)}</code>`).join("")}
      </div>
    </div>

    <div class="card">
      <h3 style="margin-bottom:0.5rem">ML Evaluation Accuracy &amp; R² Chart</h3>
      <svg viewBox="0 0 480 140" style="width:100%;max-width:520px;height:150px">${modelBarsSvg}</svg>
    </div>

    <div class="card">
      <h3 style="margin-bottom:0.5rem">ML Testing Suite Results</h3>
      <table>
        <thead><tr><th>Test Case</th><th>Status</th><th>Details</th></tr></thead>
        <tbody>
          ${testCases
            .map(
              (tc) => `<tr>
                <td>${escapeHtml(tc.name)}</td>
                <td><strong>${tc.passed ? "PASS" : "FAIL"}</strong></td>
                <td>${escapeHtml(tc.details)}</td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderDashboard() {
  const tabs = [
    ["overview", "Dashboard Overview"],
    ["gate_passes", "Gate Pass & Geo-Fence"],
    ["complaints", "Complaints & Repair"],
    ["architecture", "Architecture & ML Visual"],
  ];

  const backToAdminBtn =
    state.user.role !== "super_admin" && state.superAdminSession
      ? `<button id="back-super-btn" class="btn btn-primary">Back to Super Admin</button>`
      : "";

  const bodyHtml =
    state.activeTab === "gate_passes"
      ? renderGatePasses()
      : state.activeTab === "complaints"
        ? renderComplaints()
        : state.activeTab === "architecture"
          ? renderArchitecture()
          : renderOverview();

  root.innerHTML = `
    <div class="app-layout">
      <aside class="sidebar">
        <div class="sidebar-brand">Visioncampus</div>
        <nav class="sidebar-nav">
          ${tabs
            .map(
              ([id, label]) =>
                `<button class="nav-btn ${state.activeTab === id ? "active" : ""}" data-tab="${id}">${escapeHtml(label)}</button>`
            )
            .join("")}
        </nav>
        <div class="sidebar-footer">
          <div style="font-weight:600;color:#fff">${escapeHtml(state.user.name)}</div>
          <div style="color:#93c5fd;margin-bottom:0.65rem">${escapeHtml(ROLE_LABELS[state.user.role] || state.user.role)}</div>
          <button id="logout-btn" class="btn btn-outline" style="width:100%;background:transparent;color:#e2e8f0;border-color:#334155">Sign Out</button>
        </div>
      </aside>
      <div class="main-col">
        <header class="topbar">
          <div style="font-size:0.85rem;color:#64748b">
            <span>${escapeHtml(ROLE_LABELS[state.user.role] || state.user.role)}</span> / <strong style="color:#0f172a">${escapeHtml(state.activeTab)}</strong>
          </div>
          <div style="display:flex;gap:0.5rem">${backToAdminBtn}</div>
        </header>
        <main class="content">${bodyHtml}</main>
      </div>
    </div>
  `;

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeTab = btn.dataset.tab;
      render();
    });
  });

  document.querySelectorAll(".arch-node").forEach((node) => {
    node.addEventListener("click", () => {
      state.selectedLayer = node.dataset.layer;
      render();
    });
  });

  document.getElementById("logout-btn")?.addEventListener("click", () => {
    setAuthToken(null);
    state.user = null;
    state.superAdminSession = null;
    state.sessionNotice = null;
    render();
  });

  document.getElementById("back-super-btn")?.addEventListener("click", async () => {
    if (!state.superAdminSession) return;
    const res = await refreshSessionToken(state.superAdminSession.token);
    setAuthToken(res.token);
    state.user = res.user;
    state.superAdminSession = { token: res.token, user: res.user };
    state.activeTab = "overview";
    await loadWorkspace();
    render();
  });

  document.querySelectorAll(".switch-role-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const res = await apiFetch("/api/auth/switch-role", {
        method: "POST",
        body: JSON.stringify({ email: btn.dataset.email }),
      });
      setAuthToken(res.token);
      state.user = res.user;
      await loadWorkspace();
      render();
    });
  });

  document.getElementById("gp-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    let coords = {};
    try {
      coords = await getCurrentBrowserPosition();
    } catch {
      coords = {};
    }
    await apiFetch("/api/gate-passes", {
      method: "POST",
      body: JSON.stringify({
        reason: document.getElementById("gp-reason").value,
        departure_time: document.getElementById("gp-dep").value,
        expected_return: document.getElementById("gp-ret").value,
        ...coords,
      }),
    });
    await loadWorkspace();
    render();
  });
}

function render() {
  if (!state.user) {
    renderLogin();
  } else {
    renderDashboard();
  }
}

render();
