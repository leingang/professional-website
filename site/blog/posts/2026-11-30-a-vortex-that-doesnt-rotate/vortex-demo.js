// A wheel in the irrotational vortex ⟨−y, x⟩/(x² + y²), and in rigid rotation for contrast.
//
// Adapted from flow-demo.js in "Visualizing nonconservative vector fields". As there,
// nothing about the spin is hard-coded: the wheel's centre is carried by the field, and
// its angular velocity is measured from the flow around its rim (the average tangential
// velocity of the rim relative to the centre, divided by the radius).
//
// New here:
// - The vortex is singular at the origin, so points are carried with an adaptive step
//   (no step longer than MAXSTEP), and arrows are capped in length.
// - The work ∫F·dr done along the wheel centre's path is tallied, with the number of
//   laps around the origin.
// - The wheel's axle can be pinned, making it a curl meter that only spins.
// - The level curves of the answer's would-be potential arctan(y/x) can be shown.
//
// Builds itself inside <div id="vortex-demo"></div>. Colours come from the page's
// Bootstrap/Quarto CSS variables, so it follows light and dark mode.

const VortexPhysics = (() => {
  const FIELDS = {
    vortex: {
      label: "⟨−y, x⟩/(x² + y²) (the question's field)",
      f: (x, y) => { const r2 = x * x + y * y; return [-y / r2, x / r2]; },
    },
    rigid: {
      label: "⟨−y, x⟩ (rigid rotation)",
      f: (x, y) => [-y, x],
    },
  };

  // Scalar curl Q_x − P_y by central differences (not looked up from a table).
  function curl(F, x, y, h = 1e-4) {
    const Qx = (F(x + h, y)[1] - F(x - h, y)[1]) / (2 * h);
    const Py = (F(x, y + h)[0] - F(x, y - h)[0]) / (2 * h);
    return Qx - Py;
  }

  // Angular velocity of a rigid wheel of radius r centred at (x, y):
  // mean over the rim of (v(rim) − v(centre)) · (unit tangent), divided by r.
  // Positive = counterclockwise. The v(centre) term averages to zero around the
  // rim, so this is (circulation around the rim) / (2π r²).
  function wheelSpin(F, x, y, r, n = 64) {
    const [cx, cy] = F(x, y);
    let sum = 0;
    for (let k = 0; k < n; k++) {
      const a = (2 * Math.PI * k) / n, c = Math.cos(a), s = Math.sin(a);
      const [vx, vy] = F(x + r * c, y + r * s);
      sum += (vx - cx) * -s + (vy - cy) * c;
    }
    return sum / n / r;
  }

  // Carry a point by the flow for time dt with RK2 (midpoint) steps, none of them
  // moving the point farther than MAXSTEP (the vortex is fast near the origin).
  // Returns the work ∫F·dr along the way and the change in polar angle.
  const MAXSTEP = 0.01;
  function carry(F, p, dt) {
    let left = dt, work = 0, dtheta = 0;
    while (left > 1e-12) {
      const [ux, uy] = F(p.x, p.y);
      const h = Math.min(left, MAXSTEP / Math.max(Math.hypot(ux, uy), 1e-9));
      const mx = p.x + 0.5 * h * ux, my = p.y + 0.5 * h * uy;
      const [vx, vy] = F(mx, my);
      const dx = h * vx, dy = h * vy;
      work += vx * dx + vy * dy;
      dtheta += (mx * dy - my * dx) / (mx * mx + my * my);
      p.x += dx; p.y += dy;
      left -= h;
    }
    return { work, dtheta };
  }

  return { FIELDS, curl, wheelSpin, carry };
})();

if (typeof module !== "undefined") module.exports = VortexPhysics;

if (typeof document !== "undefined") (() => {
  const root = document.getElementById("vortex-demo");
  if (!root) return;
  const { FIELDS, curl, wheelSpin, carry } = VortexPhysics;

  // ---- DOM -----------------------------------------------------------------
  root.innerHTML = `
    <style>
      /* Outline buttons in the theme's link colour, which is legible in light and dark mode
         (the slate primary all but disappears on the dark background). */
      #vortex-demo .btn-outline-primary {
        --bs-btn-color: var(--bs-link-color); --bs-btn-border-color: var(--bs-link-color);
        --bs-btn-hover-bg: var(--bs-link-color); --bs-btn-hover-border-color: var(--bs-link-color);
        --bs-btn-hover-color: var(--bs-body-bg); --bs-btn-active-bg: var(--bs-link-color);
        --bs-btn-active-color: var(--bs-body-bg);
      }
    </style>
    <div class="d-flex flex-wrap gap-2 align-items-center mb-2">
      <select class="form-select form-select-sm w-auto" aria-label="Vector field">
        ${Object.entries(FIELDS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("")}
      </select>
      <button type="button" class="btn btn-sm btn-outline-primary" data-act="pause">Pause</button>
      <button type="button" class="btn btn-sm btn-outline-primary" data-act="reset">Reset</button>
      <div class="form-check mb-0 ms-1">
        <input class="form-check-input" type="checkbox" id="vortex-demo-pin">
        <label class="form-check-label small" for="vortex-demo-pin">Pin the axle</label>
      </div>
      <div class="form-check mb-0">
        <input class="form-check-input" type="checkbox" id="vortex-demo-phi">
        <label class="form-check-label small" for="vortex-demo-phi">Level curves of arctan(y/x)</label>
      </div>
    </div>
    <canvas style="display:block;width:100%;border:1px solid var(--bs-border-color);border-radius:.375rem;cursor:crosshair;touch-action:manipulation"
            aria-label="Vector field with a wheel carried by the flow. Click to drop the wheel."></canvas>
    <div class="small text-muted mt-1" style="font-variant-numeric:tabular-nums" aria-live="off">
      <div data-line="1"></div><div data-line="2"></div>
    </div>`;

  const select  = root.querySelector("select");
  const canvas  = root.querySelector("canvas");
  const line1   = root.querySelector('[data-line="1"]');
  const line2   = root.querySelector('[data-line="2"]');
  const pinOn   = root.querySelector("#vortex-demo-pin");
  const phiOn   = root.querySelector("#vortex-demo-phi");
  const btn = (a) => root.querySelector(`[data-act="${a}"]`);
  const ctx = canvas.getContext("2d");

  // ---- View: x from −XMAX to XMAX, y range set by the aspect ratio ----------
  const XMAX = 3.5, R = 0.45, START = { x: 1.5, y: 0 }, MINR = 0.05;
  let W = 0, H = 0, scale = 1, YMAX = 2;
  const sx = (x) => W / 2 + x * scale;
  const sy = (y) => H / 2 - y * scale;

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    W = root.clientWidth;
    H = Math.max(280, Math.round(W * 0.6));
    scale = W / (2 * XMAX);
    YMAX = H / 2 / scale;
    canvas.style.height = H + "px";
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (wheel) draw();  // resizing clears the canvas; repaint at once (matters when paused)
  }

  // ---- State ---------------------------------------------------------------
  let drop = { ...START }, wheel;
  let running = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const F = () => FIELDS[select.value].f;

  function dropAt(x, y) {
    // The field is undefined at the origin itself; nudge a click that lands on it.
    if (Math.hypot(x, y) < MINR) { x = MINR; y = 0; }
    drop = { x, y };
    wheel = { x, y, theta: Math.PI / 2, work: 0, turns: 0 };  // highlighted spoke points up
  }

  function step(dt) {
    const f = F();
    const w0 = wheelSpin(f, wheel.x, wheel.y, R);
    if (!pinOn.checked) {
      const { work, dtheta } = carry(f, wheel, dt);
      wheel.work += work;
      wheel.turns += dtheta / (2 * Math.PI);
    }
    const w1 = wheelSpin(f, wheel.x, wheel.y, R);
    wheel.theta += 0.5 * (w0 + w1) * dt;
    // Left the picture? Start over from the last drop point.
    if (Math.abs(wheel.x) > XMAX + 1 || Math.abs(wheel.y) > YMAX + 1) dropAt(drop.x, drop.y);
  }

  // ---- Drawing -------------------------------------------------------------
  function colours() {
    const cs = getComputedStyle(document.body);
    const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
    return {
      ink:    v("--bs-body-color", "#212529"),
      muted:  v("--bs-secondary-color", "rgba(33,37,41,.75)"),
      border: v("--bs-border-color", "#dee2e6"),
      accent: v("--bs-link-color", "#1f66b3"),
      bg:     v("--bs-body-bg", "#ffffff"),
    };
  }

  function arrow(x1, y1, x2, y2) {
    const a = Math.atan2(y2 - y1, x2 - x1), h = Math.min(6, Math.hypot(x2 - x1, y2 - y1) * 0.5);
    ctx.beginPath();
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - h * Math.cos(a - 0.45), y2 - h * Math.sin(a - 0.45));
    ctx.lineTo(x2 - h * Math.cos(a + 0.45), y2 - h * Math.sin(a + 0.45));
    ctx.closePath();
    ctx.fill();
  }

  // Level curves of arctan(y/x): rays from the origin, in steps of π/12. The y-axis,
  // where arctan(y/x) is undefined, is dashed.
  function drawLevelCurves(c) {
    const far = 2 * Math.hypot(XMAX, YMAX);
    ctx.save();
    ctx.strokeStyle = c.accent; ctx.globalAlpha = 0.35; ctx.lineWidth = 1;
    for (let k = -5; k <= 5; k++) {
      const a = (k * Math.PI) / 12;
      ctx.beginPath();
      ctx.moveTo(sx(-far * Math.cos(a)), sy(-far * Math.sin(a)));
      ctx.lineTo(sx(far * Math.cos(a)), sy(far * Math.sin(a)));
      ctx.stroke();
    }
    ctx.globalAlpha = 0.9; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(sx(0), 0); ctx.lineTo(sx(0), H); ctx.stroke();
    ctx.restore();
  }

  function draw() {
    const c = colours(), f = F();
    ctx.clearRect(0, 0, W, H);

    // axes
    ctx.strokeStyle = c.border; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, sy(0)); ctx.lineTo(W, sy(0));
    ctx.moveTo(sx(0), 0); ctx.lineTo(sx(0), H);
    ctx.stroke();

    if (phiOn.checked) drawLevelCurves(c);

    // Field arrows. The vortex blows up at the origin, so arrows are scaled by the
    // speed at a typical grid point and capped at the grid spacing (cut-off arrows
    // keep their direction).
    const gap = 0.4, pts = [], speeds = [];
    for (let x = -XMAX + gap / 2; x < XMAX; x += gap)
      for (let y = -Math.floor(YMAX / gap) * gap - gap / 2; y <= YMAX; y += gap) {
        const v = f(x, y);
        speeds.push(Math.hypot(v[0], v[1]));
        pts.push([x, y, v]);
      }
    speeds.sort((a, b) => a - b);
    const typical = speeds[Math.floor(0.75 * (speeds.length - 1))] || 1;
    const k = (0.6 * gap) / typical, cap = 0.9 * gap;
    ctx.globalAlpha = 0.45; ctx.strokeStyle = ctx.fillStyle = c.muted; ctx.lineWidth = 1.1;
    for (const [x, y, [vx, vy]] of pts) {
      const len = Math.hypot(vx, vy), m = Math.min(k, cap / Math.max(len, 1e-9));
      arrow(sx(x), sy(y), sx(x + m * vx), sy(y + m * vy));
    }
    ctx.globalAlpha = 1;

    // wheel: rim, four spokes, one highlighted
    const X = sx(wheel.x), Y = sy(wheel.y), r = R * scale;
    ctx.beginPath(); ctx.arc(X, Y, r, 0, 2 * Math.PI);
    ctx.globalAlpha = 0.85; ctx.fillStyle = c.bg; ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = c.accent; ctx.lineWidth = 2.5; ctx.stroke();
    for (let i = 0; i < 4; i++) {
      const a = wheel.theta + (i * Math.PI) / 2;  // math angle; screen y is flipped
      ctx.beginPath();
      ctx.moveTo(X, Y); ctx.lineTo(X + r * Math.cos(a), Y - r * Math.sin(a));
      ctx.lineWidth = i ? 1.5 : 3.5; ctx.strokeStyle = i ? c.accent : c.ink;
      ctx.stroke();
    }
    if (pinOn.checked) {  // a square axle cap marks a pinned wheel
      ctx.fillStyle = c.ink; ctx.fillRect(X - 4, Y - 4, 8, 8);
    } else {
      ctx.beginPath(); ctx.arc(X, Y, 2.5, 0, 2 * Math.PI); ctx.fillStyle = c.ink; ctx.fill();
    }

    // readout: every number is measured, not looked up
    const w = wheelSpin(f, wheel.x, wheel.y, R), cu = curl(f, wheel.x, wheel.y);
    const dir = Math.abs(w) < 5e-3 ? "no spin" : w < 0 ? "clockwise" : "counterclockwise";
    const num = (t) => (Math.abs(t) < 5e-3 ? 0 : t).toFixed(2).replace("-", "−");
    const encloses = Math.hypot(wheel.x, wheel.y) < R;
    line1.textContent =
      `Wheel at (${num(wheel.x)}, ${num(wheel.y)}) · spin ω = ${num(w)} rad/s, ${dir} · ` +
      (encloses ? "rim encloses the origin" : `curl at centre = ${num(cu)}`) +
      (running ? "" : " · paused");
    const phi = Math.abs(wheel.x) < 1e-9 ? "undefined" : num(Math.atan(wheel.y / wheel.x));
    line2.textContent = pinOn.checked
      ? "Axle pinned: the wheel can spin but not move. Click to move it."
      : `Work ∫F·dr along the wheel's path = ${num(wheel.work)} · laps around the origin = ${num(wheel.turns)}` +
        (phiOn.checked ? ` · arctan(y/x) = ${phi}` : "");
  }

  // ---- Loop and controls ---------------------------------------------------
  let last = performance.now();
  function loop(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    if (running) step(dt);
    draw();
    requestAnimationFrame(loop);
  }

  canvas.addEventListener("click", (e) => {
    const b = canvas.getBoundingClientRect();
    dropAt((e.clientX - b.left - W / 2) / scale, (H / 2 - (e.clientY - b.top)) / scale);
  });
  btn("pause").addEventListener("click", () => {
    running = !running;
    btn("pause").textContent = running ? "Pause" : "Play";
  });
  btn("reset").addEventListener("click", () => { pinOn.checked = false; dropAt(START.x, START.y); });
  select.addEventListener("change", () => dropAt(drop.x, drop.y));
  pinOn.addEventListener("change", () => dropAt(wheel.x, wheel.y));
  btn("pause").textContent = running ? "Pause" : "Play";

  new ResizeObserver(resize).observe(root);
  resize();
  dropAt(START.x, START.y);
  requestAnimationFrame(loop);
})();
