/* page logic: nav, counters, filter cards, design diagrams, results charts */
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const D = window.DATA || {};
  const C = Charts.PALETTE;

  const css = document.createElement("style");
  css.textContent = `
    @keyframes pop { 0%,100% { opacity:.25 } 40%,60% { opacity:1 } }
    @keyframes load { 0%,100% { transform: scaleY(.12) } 50% { transform: scaleY(1) } }
    .cell { animation: pop 2.6s ease-in-out infinite; }
    .coreBar { transform-box: fill-box; transform-origin: bottom; animation: load 2.4s ease-in-out infinite; }
  `;
  document.head.appendChild(css);

  /* nav highlight + reveal */
  const links = [...document.querySelectorAll("nav a")];
  const secs = links.map(a => $(a.getAttribute("href")));
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) {
      e.target.classList.add("in");
      links.forEach(a => a.classList.toggle("active", a.getAttribute("href") === "#" + e.target.id));
    }
  }), { rootMargin: "-40% 0px -50% 0px" });
  secs.forEach(s => s && io.observe(s));
  const rv = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("in"); rv.unobserve(e.target); } }), { threshold: 0.08 });
  document.querySelectorAll(".reveal").forEach(e => rv.observe(e));

  /* counters */
  document.querySelectorAll("[data-count]").forEach(el => {
    const to = parseFloat(el.dataset.count), dec = +(el.dataset.dec || 0), suf = el.dataset.suffix || "";
    const t0 = performance.now();
    (function tick(t) {
      const k = Math.min(1, (t - t0) / 1400), e = 1 - Math.pow(1 - k, 3);
      el.textContent = (to * e).toFixed(dec) + suf;
      if (k < 1) requestAnimationFrame(tick);
    })(t0);
  });

  /* hero: 8 pulsing cores */
  (function () {
    const svg = $("#heroCores"); if (!svg) return;
    let h = "";
    for (let i = 0; i < 8; i++) {
      const x = (i % 2) * 124 + 6, y = Math.floor(i / 2) * 62 + 6;
      const col = C[i % C.length];
      h += `<rect x="${x}" y="${y}" width="116" height="52" rx="10" fill="#0f1730" stroke="#243050"/>
            <text x="${x + 10}" y="${y + 20}" fill="#9aa6c4" font-size="11" font-family="monospace">T${i}</text>
            <rect x="${x + 10}" y="${y + 28}" width="96" height="14" rx="4" fill="#18213f"/>
            <rect class="coreBar" x="${x + 10}" y="${y + 28}" width="96" height="14" rx="4" fill="${col}" style="animation-delay:${(i * 0.23).toFixed(2)}s;transform-origin:left;"/>`;
    }
    svg.innerHTML = h;
    svg.querySelectorAll(".coreBar").forEach(b => { b.style.animationName = "none"; });
    // horizontal fill animation per bar
    svg.querySelectorAll(".coreBar").forEach((b, i) => {
      b.animate([{ transform: "scaleX(.08)" }, { transform: "scaleX(1)" }, { transform: "scaleX(.08)" }], { duration: 2600 + i * 180, iterations: Infinity, easing: "ease-in-out", delay: i * 120 });
    });
  })();

  /* copy buttons */
  document.querySelectorAll("[data-copy]").forEach(b => b.addEventListener("click", () => {
    navigator.clipboard && navigator.clipboard.writeText(b.dataset.copy);
    const t = b.textContent; b.textContent = "copied"; setTimeout(() => b.textContent = t, 1200);
  }));

  /* ---------- filter cards ---------- */
  function kernelGrid(rows, centerIdx, fmt) {
    const n = rows.length;
    let h = `<div class="kernel" style="grid-template-columns:repeat(${n},auto)">`;
    rows.forEach((r, j) => r.forEach((v, i) => {
      const c = (j === centerIdx && i === centerIdx) ? " c" : "";
      h += `<span class="${c.trim()}">${fmt ? fmt(v) : v}</span>`;
    }));
    return h + "</div>";
  }
  function gauss(K) {
    const sigma = 0.3 * ((K - 1) * 0.5 - 1) + 0.8, r = (K - 1) / 2, g = [], s = 0;
    let sum = 0;
    for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); g.push(v); sum += v; }
    return g.map(a => g.map(b => a * b / (sum * sum)));
  }
  const filters = [
    { id: "blur", name: "Gaussian blur", eff: "Smooths the image", desc: "A k x k Gaussian kernel (3x3 up to 25x25), with sigma chosen the way OpenCV does when sigma is 0. The picture here uses 9x9.", k: kernelGrid(gauss(5), 2, v => v.toFixed(3)), note: "5x5 kernel shown" },
    { id: "sharpen", name: "Sharpen", eff: "Makes edges crisper", desc: "The centre pixel is boosted and the four neighbours subtracted, which exaggerates local contrast.", k: kernelGrid([[0, -1, 0], [-1, 5, -1], [0, -1, 0]], 1) },
    { id: "sobel", name: "Sobel edges", eff: "Finds edges, on grayscale", desc: "Two integer kernels measure change left-right (gx) and up-down (gy). The output is sqrt(gx&sup2; + gy&sup2;), computed exactly with no float rounding.", k: kernelGrid([[-1, 0, 1], [-2, 0, 2], [-1, 0, 1]], 1) + " " + kernelGrid([[-1, -2, -1], [0, 0, 0], [1, 2, 1]], 1), note: "gx and gy" },
    { id: "laplacian", name: "Laplacian edges", eff: "Finds edges in every direction", desc: "The 8-neighbour Laplacian on grayscale. The response can be negative, so its absolute value is shown.", k: kernelGrid([[1, 1, 1], [1, -8, 1], [1, 1, 1]], 1) }
  ];
  $("#filterCards").innerHTML = filters.map(f => `
    <div class="card filter-card">
      <h3>${f.name}</h3><div class="eff">${f.eff}</div>
      <div class="ba"><span>ORIGINAL</span><span>FILTERED</span></div>
      <img src="assets/compare_${f.id}.jpg" alt="${f.name} before and after" loading="lazy">
      <p style="color:var(--muted);font-size:14px;margin:12px 0 0">${f.desc}</p>
      ${f.k}<div class="note" style="margin-top:6px">${f.note || ""}</div>
    </div>`).join("");

  /* ---------- design diagrams ---------- */
  function modeSvg(kind) {
    const cols = 12, rows = 8, s = 26, g = 3, W = cols * s, H = rows * s;
    let h = `<svg viewBox="0 0 ${W} ${H}">`;
    let order = 0;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      let w;
      if (kind === "rows") w = Math.floor(y / 2);
      else if (kind === "tiles") w = Math.floor((Math.floor(y / 2) * 4 + Math.floor(x / 3)) / 4);
      else w = (x + y * cols) % 4;
      let seq;
      if (kind === "rows") seq = y;
      else if (kind === "tiles") seq = Math.floor(y / 2) * 4 + Math.floor(x / 3);
      else seq = x + y * cols;
      const delay = (kind === "pixels" ? seq * 0.03 : seq * 0.18).toFixed(2);
      h += `<rect class="cell" x="${x * s + g / 2}" y="${y * s + g / 2}" width="${s - g}" height="${s - g}" rx="4" fill="${C[w]}" style="animation-delay:${delay}s"/>`;
    }
    return h + "</svg>";
  }
  const modes = [
    { k: "rows", t: "rows", d: "One loop iteration is one row. Rows are long, so the scheduling cost is tiny compared with the work. This was the fastest and simplest." },
    { k: "tiles", t: "tiles", d: "One iteration is a small block, such as 256x64, for better cache use. About as fast as rows here, though some block shapes were slower." },
    { k: "pixels", t: "pixels", d: "One iteration per pixel. Included on purpose: the scheduling cost is larger than the work, so it was the slowest." }
  ];
  $("#modeCards").innerHTML = modes.map(m => `<div class="card mode-card">${modeSvg(m.k)}<h3>${m.t}</h3><p>${m.d}</p></div>`).join("");

  /* ---------- results ---------- */
  const THREADS = [1, 2, 4, 8, 16];
  const num = v => +v;
  function ptsFor(rows, keyFn, yField) {
    const m = new Map();
    rows.forEach(r => { const k = keyFn(r); if (!m.has(k)) m.set(k, []); m.get(k).push([num(r.threads), num(r[yField])]); });
    m.forEach(v => v.sort((a, b) => a[0] - b[0]));
    return m;
  }
  function withSeqAt1(rows) { // the sequential row counts as the 1-thread point
    return rows.filter(r => r.mode !== "seq");
  }
  const FILT = ["blur", "sharpen", "sobel", "laplacian"];

  function panel(title, sub, insights, chartFn, extra) {
    const root = document.createElement("div");
    root.className = "chart-wrap";
    root.innerHTML = `<div class="card chart-box"><div class="ttl">${title}</div><div class="sub">${sub}</div>${extra || ""}<div class="host"></div></div>
      <div class="card insight"><h4>What to notice</h4><ul>${insights.map(i => `<li>${i}</li>`).join("")}</ul></div>`;
    chartFn(root.querySelector(".host"), root);
    return root;
  }
  function toggle(root, name, opts, cur, on) {
    const t = document.createElement("div"); t.className = "toggle";
    t.innerHTML = opts.map(o => `<button data-v="${o[0]}" class="${o[0] === cur ? "on" : ""}">${o[1]}</button>`).join("");
    t.querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
      t.querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b));
      on(b.dataset.v);
    }));
    return t;
  }

  const tabs = {
    scaling() {
      const state = { size: "8000", metric: "speedup" };
      const root = document.createElement("div");
      const draw = () => {
        const rows = withSeqAt1(state.size === "8000" ? D.scaling : D.scaling_20000);
        const px = state.size === "8000" ? "8000 x 8000" : "20000 x 20000";
        const mname = { speedup: "Speedup", efficiency: "Efficiency", time_min: "Time (s)" }[state.metric];
        const series = [...ptsFor(rows, r => r.filter, state.metric)].map(([k, pts], i) => ({ name: k, pts, color: C[i] }));
        // sequential counts as threads=1 for time chart when 1-thread parallel exists, nothing extra needed
        const body = panel(`${mname} vs threads, ${px}`, "Row decomposition, static schedule. Speedup compares with the sequential version.",
          [
            "At <b>8 threads</b> the speedup is about <b>2.7x to 3.2x</b> on 8000&times;8000, far below the ideal 8x.",
            "<b>16 threads adds almost nothing</b>: the CPU has only 8 hardware threads (4 cores).",
            "On <b>20000&times;20000</b>, sharpen, Sobel and Laplacian reach <b>4.2x to 4.5x</b>, so bigger images scale better.",
            "The blur point at 20000&times;20000 (1.4x) looks disturbed by background load and is not trusted."
          ],
          host => Charts.line(host, {
            series, xTicks: THREADS, xLog: true, xLabel: "threads", yLabel: mname,
            ideal: state.metric === "speedup", yMax: state.metric === "efficiency" ? 1.1 : undefined,
            fmt: v => state.metric === "time_min" ? v.toFixed(3) + " s" : v.toFixed(2)
          }));
        root.innerHTML = "";
        const bar = document.createElement("div");
        bar.style.display = "flex"; bar.style.gap = "18px"; bar.style.flexWrap = "wrap";
        bar.appendChild(toggle(root, "size", [["8000", "8000 x 8000"], ["20000", "20000 x 20000"]], state.size, v => { state.size = v; draw(); }));
        bar.appendChild(toggle(root, "metric", [["speedup", "Speedup"], ["efficiency", "Efficiency"], ["time_min", "Time"]], state.metric, v => { state.metric = v; draw(); }));
        root.appendChild(bar); root.appendChild(body);
      };
      draw();
      return root;
    },
    schedules() {
      const state = { f: "blur" };
      const root = document.createElement("div");
      const draw = () => {
        const rows = withSeqAt1(D.schedules).filter(r => r.filter === state.f);
        const series = [...ptsFor(rows, r => r.schedule, "speedup")].map(([k, pts], i) => ({ name: k, pts, color: C[i] }));
        const body = panel(`Loop schedules, ${state.f}, 4000 x 4000`, "Speedup for each OpenMP schedule (name:chunk).",
          ["<b>static, dynamic and guided are all within a few percent</b> of each other.",
            "Every row costs the same amount of work, so there is <b>nothing for dynamic to balance</b>; it only adds overhead.",
            "<b>static</b> is the cheapest choice here. Dynamic matters when work is uneven, such as images of different sizes."],
          host => Charts.line(host, { series, xTicks: THREADS, xLog: true, xLabel: "threads", yLabel: "speedup", ideal: true }));
        root.innerHTML = "";
        root.appendChild(toggle(root, "f", [["blur", "Blur 5x5"], ["sobel", "Sobel"]], state.f, v => { state.f = v; draw(); }));
        root.appendChild(body);
      };
      draw(); return root;
    },
    modes() {
      const rows = withSeqAt1(D.modes);
      const series = [...ptsFor(rows, r => r.mode === "rows" ? "rows" : "tiles " + r.tile, "speedup")].map(([k, pts], i) => ({ name: k, pts, color: C[i] }));
      return panel("Rows versus tiles, blur 7x7, 4000 x 4000", "Speedup with different tile shapes.",
        ["<b>64x64 and 256x64 tiles perform like plain rows</b> (about 3.2x to 3.4x at 8 threads).",
          "Odd shapes such as <b>1024x16 and 512x256</b> were slower on one thread (5.5 s and 5.1 s against 1.5 s), so tile shape matters.",
          "Rows are already long and cache friendly, so tiling gives no gain for this workload."],
        host => Charts.line(host, { series, xTicks: THREADS, xLog: true, xLabel: "threads", yLabel: "speedup", ideal: true }));
    },
    pixels() {
      const rows = D.pixels;
      const seq = rows.find(r => r.mode === "seq");
      const par = rows.filter(r => r.mode !== "seq");
      const m = ptsFor(par, r => r.mode + " / " + r.schedule, "time_min");
      const series = [...m].map(([k, pts], i) => ({ name: k, pts, color: C[i] }));
      if (seq) series.push({ name: "sequential", pts: THREADS.map(t => [t, +seq.time_min]), color: "#9aa6c4", dashed: true, width: 1.8 });
      return panel("Task size: one row versus one pixel per iteration", "Time in seconds, blur 7x7, 2000 x 2000. Lower is better.",
        ["<b>Per-pixel tasks are clearly slower</b>: with dynamic scheduling it only reaches about 1.3x, against 3.4x for rows.",
          "Each pixel needs only a few multiplications, but the scheduler must hand out <b>millions of tiny tasks</b>. Its cost is bigger than the work.",
          "This is <b>granularity</b>: tasks must be big enough to hide the overhead of handing them out."],
        host => Charts.line(host, { series, xTicks: THREADS, xLog: true, xLabel: "threads", yLabel: "time (s)", fmt: v => v.toFixed(3) + " s" }));
    },
    kernel() {
      const rows = withSeqAt1(D.kernel);
      const series = [...ptsFor(rows, r => r.ksize, "speedup")].map(([k, pts], i) => ({ name: k + "x" + k, pts, color: C[i] }));
      return panel("Gaussian blur: effect of kernel size", "Speedup, 4000 x 4000.",
        ["<b>Bigger kernels scale better</b> (about 2.5x to 3.6x for 5x5 up to 25x25 at 8 threads): more arithmetic for each byte read means memory is less of a limit.",
          "The <b>3x3 line looks too good</b> (6.5x). Its sequential time was slower than the 5x5 one, so that is measurement noise.",
          "This test should be repeated on a quiet machine."],
        host => Charts.line(host, { series, xTicks: THREADS, xLog: true, xLabel: "threads", yLabel: "speedup", ideal: true }));
    },
    sizes() {
      const state = { f: "blur" };
      const root = document.createElement("div");
      const draw = () => {
        const rows = withSeqAt1(D.sizes).filter(r => r.filter === state.f && [2, 4, 8, 16].includes(+r.threads));
        const m = new Map();
        rows.forEach(r => { const k = r.threads + " threads"; if (!m.has(k)) m.set(k, []); m.get(k).push([+r.width, +r.speedup]); });
        m.forEach(v => v.sort((a, b) => a[0] - b[0]));
        const series = [...m].map(([k, pts], i) => ({ name: k, pts, color: C[i] }));
        const body = panel(`Speedup vs image size, ${state.f}`, "Images from 1000 x 1000 to 8000 x 8000.",
          ["The trend is <b>not clean</b>: Sobel looked better on the smallest image (5.0x at 1000x1000, 3.6x at 8000x8000).",
            "A 1000x1000 Sobel takes only <b>a few milliseconds</b>, so timer resolution and cache effects probably explain it.",
            "Larger images keep every thread busy for longer, so fixed start-up costs matter less."],
          host => Charts.line(host, { series, xTicks: [1000, 2000, 4000, 8000], xLog: true, xLabel: "image side (pixels)", yLabel: "speedup" }));
        root.innerHTML = "";
        root.appendChild(toggle(root, "f", [["blur", "Blur"], ["sobel", "Sobel"]], state.f, v => { state.f = v; draw(); }));
        root.appendChild(body);
      };
      draw(); return root;
    },
    batch() {
      const state = { f: "blur" };
      const root = document.createElement("div");
      const draw = () => {
        const rows = D.batch.filter(r => r.strategy !== "seq" && r.filter === state.f);
        const m = new Map();
        rows.forEach(r => { if (!m.has(r.strategy)) m.set(r.strategy, []); m.get(r.strategy).push([+r.threads, +r.speedup]); });
        m.forEach(v => v.sort((a, b) => a[0] - b[0]));
        const names = { outer: "outer (image per thread)", inner: "inner (threads share one image)", nested: "nested (4 x 2)" };
        const series = [...m].map(([k, pts], i) => ({ name: names[k] || k, pts, color: C[i] }));
        const body = panel(`Batch of 40 4K images, ${state.f}`, "Three ways to use the threads on many images.",
          ["<b>Outer</b>: each thread takes whole images and works alone. <b>Inner</b>: images one after another, all threads share each image. <b>Nested</b>: both.",
            "<b>Sobel: outer is best</b> (4.2x, against 3.5x inner and 3.7x nested). For cheap work, sharing one image costs more than it saves.",
            "<b>Blur: all three are close</b> (3.0x to 3.3x). Nested gave no clear gain."],
          host => Charts.line(host, { series, xTicks: THREADS, xLog: true, xLabel: "threads", yLabel: "speedup", ideal: true }));
        root.innerHTML = "";
        root.appendChild(toggle(root, "f", [["blur", "Blur"], ["sobel", "Sobel"]], state.f, v => { state.f = v; draw(); }));
        root.appendChild(body);
      };
      draw(); return root;
    }
  };
  const tabNames = [["scaling", "Thread scaling"], ["schedules", "Schedules"], ["modes", "Rows vs tiles"], ["pixels", "Task size"], ["kernel", "Kernel size"], ["sizes", "Image size"], ["batch", "Batch of images"]];
  const tabBar = $("#resTabs"), body = $("#resBody");
  function show(name) {
    tabBar.querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.v === name));
    body.innerHTML = ""; body.appendChild(tabs[name]());
  }
  tabBar.innerHTML = tabNames.map(t => `<button data-v="${t[0]}">${t[1]}</button>`).join("");
  tabBar.querySelectorAll("button").forEach(b => b.addEventListener("click", () => show(b.dataset.v)));
  show("scaling");

  /* ---------- findings table ---------- */
  const finds = [
    ["About 3x speedup at 8 threads, not 8x", "The CPU has 4 real cores. Two threads on one core share it."],
    ["16 threads is no better than 8", "There are only 8 hardware threads. Extra threads just wait."],
    ["Up to 4.5x on a very large image", "More work per thread compared with fixed overheads."],
    ["static, dynamic and guided are about equal", "Every row costs the same, so there is nothing to balance."],
    ["Tiles are about equal to rows", "Rows are already long and cache friendly."],
    ["One pixel per task is much slower", "Handing out millions of tiny tasks costs more than doing them."],
    ["Bigger blur kernels scale better", "More arithmetic per byte read, so memory is less of a limit."],
    ["For many images, outer is usually best", "Whole images are independent, so threads never wait for each other."]
  ];
  $("#findTable").innerHTML = "<tr><th>Finding</th><th>Why</th></tr>" + finds.map(f => `<tr><td>${f[0]}</td><td class="why">${f[1]}</td></tr>`).join("");
})();
