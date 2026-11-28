// Drop a rigid wheel into a planar vector field and watch it drift and spin.
//
// Nothing about the spin is hard-coded: the wheel's centre is carried by the
// field, and its angular velocity is measured from the flow around its rim
// (the average tangential velocity of the rim relative to the centre, divided
// by the radius). For a linear field that average is exactly curl/2.
//
// Builds itself inside <div id="flow-demo"></div>. Colours come from the
// page's Bootstrap/Quarto CSS variables, so it follows light and dark mode.

const FlowPhysics = (() => {
  const FIELDS = {
    shear: { label: "⟨y, 0⟩ (the original field)",            f: (x, y) => [y, 0] },
    grad:  { label: "⟨y/2, x/2⟩ = ∇(xy/2) (conservative part)", f: (x, y) => [y / 2, x / 2] },
    rot:   { label: "⟨y/2, −x/2⟩ (rotational part)",           f: (x, y) => [y / 2, -x / 2] },
  };

  // Scalar curl Q_x − P_y by central differences (not looked up from a table).
  function curl(F, x, y, h = 1e-4) {
    const Qx = (F(x + h, y)[1] - F(x - h, y)[1]) / (2 * h);
    const Py = (F(x, y + h)[0] - F(x, y - h)[0]) / (2 * h);
    return Qx - Py;
  }

  // Angular velocity of a rigid wheel of radius r centred at (x, y):
  // mean over the rim of (v(rim) − v(centre)) · (unit tangent), divided by r.
  // Positive = counterclockwise.
  function wheelSpin(F, x, y, r, n = 32) {
    const [cx, cy] = F(x, y);
    let sum = 0;
    for (let k = 0; k < n; k++) {
      const a = (2 * Math.PI * k) / n, c = Math.cos(a), s = Math.sin(a);
      const [vx, vy] = F(x + r * c, y + r * s);
      sum += (vx - cx) * -s + (vy - cy) * c;
    }
    return sum / n / r;
  }

  // One RK2 (midpoint) step for a point carried by the flow.
  function carry(F, p, dt) {
    const [ux, uy] = F(p.x, p.y);
    const [vx, vy] = F(p.x + 0.5 * dt * ux, p.y + 0.5 * dt * uy);
    p.x += dt * vx;
    p.y += dt * vy;
  }

  return { FIELDS, curl, wheelSpin, carry };
})();

if (typeof module !== "undefined") module.exports = FlowPhysics;

if (typeof document !== "undefined") (() => {
  const root = document.getElementById("flow-demo");
  if (!root) return;
  const { FIELDS, curl, wheelSpin, carry } = FlowPhysics;

  // ---- DOM -----------------------------------------------------------------
  root.innerHTML = `
    <style>
      /* Outline buttons in the theme's link colour, which is legible in light and dark mode
         (the slate primary all but disappears on the dark background). */
      #flow-demo .btn-outline-primary {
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
      <button type="button" class="btn btn-sm btn-outline-primary" data-act="square">Re-square fluid</button>
      <div class="form-check mb-0 ms-1">
        <input class="form-check-input" type="checkbox" id="flow-demo-wheel">
        <label class="form-check-label small" for="flow-demo-wheel">Wheel</label>
      </div>
      <div class="form-check mb-0">
        <input class="form-check-input" type="checkbox" id="flow-demo-parcel">
        <label class="form-check-label small" for="flow-demo-parcel">Fluid square</label>
      </div>
    </div>
    <canvas style="display:block;width:100%;border:1px solid var(--bs-border-color);border-radius:.375rem;cursor:crosshair;touch-action:manipulation"
            aria-label="Vector field with a wheel carried by the flow. Click to drop the wheel."></canvas>
    <div class="small text-muted mt-1" style="font-variant-numeric:tabular-nums" aria-live="off"></div>`;

  const select  = root.querySelector("select");
  const canvas  = root.querySelector("canvas");
  const readout = root.querySelector(".text-muted");
  const parcelOn = root.querySelector("#flow-demo-parcel");
  const wheelOn  = root.querySelector("#flow-demo-wheel");
  const btn = (a) => root.querySelector(`[data-act="${a}"]`);
  const ctx = canvas.getContext("2d");

  // ---- View: x from −6 to 6, y range set by the aspect ratio ----------------
  const XMAX = 6, R = 0.5, HALF = 0.55, START = { x: -3, y: 1.5 };
  let W = 0, H = 0, scale = 1, YMAX = 3.5;
  const sx = (x) => W / 2 + x * scale;
  const sy = (y) => H / 2 - y * scale;

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    W = root.clientWidth;
    H = Math.max(260, Math.round(W * 0.6));
    scale = W / (2 * XMAX);
    YMAX = H / 2 / scale;
    canvas.style.height = H + "px";
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (wheel) draw();  // resizing clears the canvas; repaint at once (matters when paused)
  }

  // ---- State ---------------------------------------------------------------
  let drop = { ...START }, wheel, parcel;
  let running = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const F = () => FIELDS[select.value].f;

  function makeParcel(cx, cy) {
    const pts = [], n = 8;  // points along each edge, so curved flows would show
    const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
    for (let e = 0; e < 4; e++) {
      const [ax, ay] = corners[e], [bx, by] = corners[(e + 1) % 4];
      for (let i = 0; i < n; i++) {
        const t = i / n;
        pts.push({ x: cx + HALF * (ax + t * (bx - ax)), y: cy + HALF * (ay + t * (by - ay)) });
      }
    }
    return pts;
  }
  function dropAt(x, y) {
    drop = { x, y };
    wheel = { x, y, theta: Math.PI / 2 };  // highlighted spoke starts pointing up
    parcel = makeParcel(x, y);
  }

  function step(dt) {
    const f = F();
    const w0 = wheelSpin(f, wheel.x, wheel.y, R);
    carry(f, wheel, dt);
    const w1 = wheelSpin(f, wheel.x, wheel.y, R);
    wheel.theta += 0.5 * (w0 + w1) * dt;
    for (const p of parcel) carry(f, p, dt);
    // Left the picture? Start over from the last drop point.
    if (Math.abs(wheel.x) > XMAX + 1 || Math.abs(wheel.y) > YMAX + 1) dropAt(drop.x, drop.y);
  }

  // ---- Drawing -------------------------------------------------------------
  function colours() {
    const cs = getComputedStyle(document.body);
    const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
    const dark = document.body.classList.contains("quarto-dark");
    return {
      fluid:  dark ? v("--bs-secondary-color", "#adb5bd") : v("--bs-primary", "#2c3e5c"),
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

  function draw() {
    const c = colours(), f = F();
    ctx.clearRect(0, 0, W, H);

    // axes
    ctx.strokeStyle = c.border; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, sy(0)); ctx.lineTo(W, sy(0));
    ctx.moveTo(sx(0), 0); ctx.lineTo(sx(0), H);
    ctx.stroke();

    // field arrows, scaled so the longest fits between grid points
    const gap = 0.75, pts = [];
    let vmax = 1e-9;
    for (let x = -XMAX + gap / 2; x < XMAX; x += gap)
      for (let y = -Math.floor(YMAX / gap) * gap; y <= YMAX; y += gap) {
        const v = f(x, y);
        vmax = Math.max(vmax, Math.hypot(v[0], v[1]));
        pts.push([x, y, v]);
      }
    const k = (0.85 * gap) / vmax;
    ctx.globalAlpha = 0.45; ctx.strokeStyle = ctx.fillStyle = c.muted; ctx.lineWidth = 1.1;
    for (const [x, y, [vx, vy]] of pts) arrow(sx(x), sy(y), sx(x + k * vx), sy(y + k * vy));
    ctx.globalAlpha = 1;

    // fluid square (material points carried by the flow)
    if (parcelOn.checked) {
      ctx.beginPath();
      parcel.forEach((p, i) => (i ? ctx.lineTo(sx(p.x), sy(p.y)) : ctx.moveTo(sx(p.x), sy(p.y))));
      ctx.closePath();
      ctx.globalAlpha = 0.15; ctx.fillStyle = c.fluid; ctx.fill();
      ctx.globalAlpha = 0.9; ctx.strokeStyle = c.fluid; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // wheel: rim, four spokes, one highlighted (still simulated while hidden)
    if (wheelOn.checked) {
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
      ctx.beginPath(); ctx.arc(X, Y, 2.5, 0, 2 * Math.PI); ctx.fillStyle = c.ink; ctx.fill();
    }

    // readout: both numbers are measured, not looked up
    const w = wheelSpin(f, wheel.x, wheel.y, R), cu = curl(f, wheel.x, wheel.y);
    const dir = Math.abs(w) < 1e-6 ? "no spin" : w < 0 ? "clockwise" : "counterclockwise";
    const num = (t) => (Math.abs(t) < 5e-3 ? 0 : t).toFixed(2).replace("-", "−");
    if (!wheelOn.checked && !parcelOn.checked) {
      readout.textContent = "Turn on the wheel or the fluid square, then click anywhere to drop it.";
      return;
    }
    readout.textContent =
      (wheelOn.checked
        ? `Wheel at (${num(wheel.x)}, ${num(wheel.y)}) · spin ω = ${num(w)} rad/s, ${dir} · curl = ${num(cu)}`
        : `Curl at (${num(wheel.x)}, ${num(wheel.y)}) = ${num(cu)}`) +
      (running ? "" : " · paused");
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
  btn("reset").addEventListener("click", () => dropAt(START.x, START.y));
  btn("square").addEventListener("click", () => (parcel = makeParcel(wheel.x, wheel.y)));
  select.addEventListener("change", () => dropAt(drop.x, drop.y));
  // Both start hidden. When the first one is switched on, restart from the drop point
  // so the reader sees the motion from the beginning rather than mid-flight.
  for (const [box, other] of [[wheelOn, parcelOn], [parcelOn, wheelOn]])
    box.addEventListener("change", () => { if (box.checked && !other.checked) dropAt(drop.x, drop.y); });
  btn("pause").textContent = running ? "Pause" : "Play";

  new ResizeObserver(resize).observe(root);
  resize();
  dropAt(START.x, START.y);
  requestAnimationFrame(loop);
})();
