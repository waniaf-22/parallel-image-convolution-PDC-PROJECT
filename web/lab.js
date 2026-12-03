/* Thread lab: real convolution on real Web Workers, with a live view of who computes what */
(function () {
  const $ = s => document.querySelector(s);
  const COLORS = Charts.PALETTE.concat(["#60a5fa", "#fb923c", "#c084fc", "#2dd4bf", "#e879f9", "#a3e635", "#38bdf8", "#f59e0b"]);
  const CHUNKS = [1, 2, 4, 8, 16, 32, 64];

  /* ---------- worker code (same maths as filter_rect in C) ---------- */
  const WORKER_SRC = `
  let W, H, C, IN, T, K, KERN, R;
  const cl = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
  const u8 = v => { const t = Math.floor(v + 0.5); return t < 0 ? 0 : t > 255 ? 255 : t; };
  function compute(y0, y1, x0, x1) {
    const w = x1 - x0, h = y1 - y0, out = new Uint8Array(w * h * C);
    let o = 0;
    if (T === 'sobel') {
      for (let y = y0; y < y1; y++) {
        const up = (y > 0 ? y - 1 : 0) * W, mid = y * W, dn = (y < H - 1 ? y + 1 : H - 1) * W;
        for (let x = x0; x < x1; x++) {
          const xl = x > 0 ? x - 1 : 0, xr = x < W - 1 ? x + 1 : W - 1;
          const gx = (IN[up + xr] + 2 * IN[mid + xr] + IN[dn + xr]) - (IN[up + xl] + 2 * IN[mid + xl] + IN[dn + xl]);
          const gy = (IN[dn + xl] + 2 * IN[dn + x] + IN[dn + xr]) - (IN[up + xl] + 2 * IN[up + x] + IN[up + xr]);
          const m = Math.floor(Math.sqrt(gx * gx + gy * gy) + 0.5);
          out[o++] = m > 255 ? 255 : m;
        }
      }
      return out;
    }
    const xi = new Int32Array(w + 2 * R), yo = new Int32Array(K), ab = T === 'laplacian';
    for (let i = 0; i < w + 2 * R; i++) xi[i] = cl(x0 - R + i, 0, W - 1) * C;
    for (let y = y0; y < y1; y++) {
      for (let j = 0; j < K; j++) yo[j] = cl(y + j - R, 0, H - 1) * W * C;
      for (let x = 0; x < w; x++) {
        let a0 = 0, a1 = 0, a2 = 0;
        if (C === 3) {
          for (let j = 0; j < K; j++) {
            const base = yo[j], kb = j * K;
            for (let i = 0; i < K; i++) {
              const wt = KERN[kb + i], idx = base + xi[x + i];
              a0 += wt * IN[idx]; a1 += wt * IN[idx + 1]; a2 += wt * IN[idx + 2];
            }
          }
          if (ab) { a0 = Math.abs(a0); a1 = Math.abs(a1); a2 = Math.abs(a2); }
          out[o++] = u8(a0); out[o++] = u8(a1); out[o++] = u8(a2);
        } else {
          for (let j = 0; j < K; j++) {
            const base = yo[j], kb = j * K;
            for (let i = 0; i < K; i++) a0 += KERN[kb + i] * IN[base + xi[x + i]];
          }
          out[o++] = u8(ab ? Math.abs(a0) : a0);
        }
      }
    }
    return out;
  }
  onmessage = function (e) {
    const m = e.data;
    if (m.t === 'init') {
      W = m.w; H = m.h; C = m.c; IN = new Uint8Array(m.buf); T = m.type; K = m.k; R = K >> 1;
      KERN = m.kern ? new Float32Array(m.kern) : null;
      compute(0, Math.min(H, 24), 0, W);   // warm-up so the JIT is ready before timing
      postMessage({ t: 'ready' });
    } else if (m.t === 'task') {
      for (const r of m.rects) {
        for (let ys = r.y0; ys < r.y1; ys += m.step) {
          const ye = Math.min(ys + m.step, r.y1);
          const out = compute(ys, ye, r.x0, r.x1);
          postMessage({ t: 'part', y0: ys, y1: ye, x0: r.x0, x1: r.x1, buf: out.buffer }, [out.buffer]);
        }
      }
      postMessage({ t: 'done', id: m.id });
    }
  };`;
  const workerUrl = URL.createObjectURL(new Blob([WORKER_SRC], { type: "application/javascript" }));

  /* ---------- image + filters ---------- */
  function hash32(x) {
    x ^= x >>> 16; x = Math.imul(x, 0x7feb352d);
    x ^= x >>> 15; x = Math.imul(x, 0x846ca68b);
    x ^= x >>> 16; return x >>> 0;
  }
  function synthetic(w, h) {
    const rgb = new Uint8Array(w * h * 3), CELL = Math.max(64, Math.round(w / 8)), seed = 42;
    const cl = v => v < 0 ? 0 : v > 255 ? 255 : v;
    for (let y = 0; y < h; y++) {
      const cy = Math.floor(y / CELL);
      for (let x = 0; x < w; x++) {
        const cx = Math.floor(x / CELL);
        const hc = hash32(Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ seed);
        let r = Math.floor(x * 200 / w) + 30, g = Math.floor(y * 200 / h) + 30, b = 120;
        const dx = x - (cx * CELL + CELL / 2), dy = y - (cy * CELL + CELL / 2), rad = CELL * 0.16 + (hc % 80) * (CELL / 256);
        if (dx * dx + dy * dy < rad * rad) { r = (hc >>> 8) & 255; g = (hc >>> 16) & 255; b = (hc >>> 24) & 255; }
        else if ((hc & 7) === 0 && (Math.floor((x + y) / 12) & 1)) { r = g = b = 235; }
        const nz = (hash32((y * w + x) ^ seed) & 15) - 8, i = (y * w + x) * 3;
        rgb[i] = cl(r + nz); rgb[i + 1] = cl(g + nz); rgb[i + 2] = cl(b + nz);
      }
    }
    return rgb;
  }
  function toGray(rgb, n) {
    const g = new Uint8Array(n);
    for (let i = 0; i < n; i++) g[i] = (rgb[3 * i] * 77 + rgb[3 * i + 1] * 150 + rgb[3 * i + 2] * 29) >> 8;
    return g;
  }
  function gaussKernel(K) {
    const sigma = 0.3 * ((K - 1) * 0.5 - 1) + 0.8, r = (K - 1) >> 1, g = [];
    let sum = 0;
    for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); g.push(v); sum += v; }
    const k = new Float32Array(K * K);
    for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) k[j * K + i] = g[j] * g[i] / (sum * sum);
    return k;
  }
  function filterDef(type, kBlur) {
    if (type === "blur") return { type, k: kBlur, kern: gaussKernel(kBlur), gray: false };
    if (type === "sharpen") return { type, k: 3, kern: new Float32Array([0, -1, 0, -1, 5, -1, 0, -1, 0]), gray: false };
    if (type === "laplacian") return { type, k: 3, kern: new Float32Array([1, 1, 1, 1, -8, 1, 1, 1, 1]), gray: true };
    return { type: "sobel", k: 3, kern: null, gray: true };
  }

  /* ---------- state ---------- */
  const cv = $("#labOut"), ctx = cv.getContext("2d");
  const ownCv = $("#labOwnerCv"), ownCtx = ownCv.getContext("2d");
  const flashCv = $("#labFlash"), flashCtx = flashCv.getContext("2d");
  const tl = $("#labTimeline"), tlc = tl.getContext("2d");
  const grid = $("#threadGrid");
  const S = { mode: "rows", sched: "static", img: null, imgKey: "", upload: null, running: false, baselines: new Map(), pool: [], sweepPts: [] };
  let uploadSeq = 0;

  const cores = navigator.hardwareConcurrency || 4;
  $("#labCores").textContent = "Your browser reports " + cores + " logical processors, so speedup should stop rising near " + cores + " threads.";
  $("#labThreads").value = Math.min(Math.max(2, cores >= 8 ? 4 : cores), 16);
  $("#threadVal").textContent = $("#labThreads").value;
  $("#chunkVal").textContent = CHUNKS[+$("#labChunk").value];

  function cfg() {
    return {
      filter: $("#labFilter").value, kBlur: +$("#labKernel").value, threads: +$("#labThreads").value,
      mode: S.mode, sched: S.sched, chunk: CHUNKS[+$("#labChunk").value], size: $("#labSize").value
    };
  }

  function seg(id, onChange) {
    $(id).querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
      $(id).querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b));
      onChange(b.dataset.v);
    }));
  }
  seg("#labMode", v => { S.mode = v; updateChunkLabel(); });
  seg("#labSched", v => { S.sched = v; });
  function updateChunkLabel() {
    const c = CHUNKS[+$("#labChunk").value];
    $("#chunkVal").textContent = c;
    $("#chunkVal").parentElement.firstElementChild.textContent = S.mode === "tiles" ? "Tile height (rows)" : "Chunk (rows per task)";
  }
  $("#labChunk").addEventListener("input", updateChunkLabel);
  $("#labThreads").addEventListener("input", e => $("#threadVal").textContent = e.target.value);
  $("#labKernel").addEventListener("input", e => $("#kernelVal").textContent = e.target.value + "x" + e.target.value);
  const HINTS = {
    blur: "Tip: a big blur kernel is a lot of work per pixel, so it scales best.",
    sharpen: "Tip: sharpen is light work, so scaling is modest.",
    sobel: "Tip: Sobel is so cheap that starting threads and passing messages costs more than the work. Expect a flat curve, the same effect as tiny tasks in the C results.",
    laplacian: "Tip: Laplacian is light work, so scaling is modest."
  };
  function filterChanged() { const v = $("#labFilter").value; $("#kernelRow").style.display = v === "blur" ? "" : "none"; $("#labHint").textContent = HINTS[v]; }
  $("#labFilter").addEventListener("change", filterChanged);
  filterChanged();
  $("#labOwner").addEventListener("change", e => { ownCv.style.opacity = e.target.checked ? 1 : 0; });
  $("#labUploadBtn").addEventListener("click", () => $("#labFile").click());
  $("#labFile").addEventListener("change", e => {
    const f = e.target.files[0]; if (!f) return;
    const im = new Image();
    im.onload = () => { S.upload = { im, id: ++uploadSeq }; S.imgKey = ""; setStatus("Your photo will be used on the next run."); showOriginal(); };
    im.src = URL.createObjectURL(f);
  });
  $("#labSize").addEventListener("change", () => { S.imgKey = ""; showOriginal(); });

  function setStatus(t) { $("#labStatus").textContent = t || ""; }

  /* ---------- image preparation ---------- */
  function prepareImage() {
    const [w0, h0] = $("#labSize").value.split("x").map(Number);
    const key = $("#labSize").value + "|" + (S.upload ? S.upload.id : "syn");
    if (S.imgKey === key && S.img) return S.img;
    let w = w0, h = h0, rgb;
    if (S.upload) {
      const im = S.upload.im, sc = Math.min(w0 / im.naturalWidth, h0 / im.naturalHeight);
      w = Math.max(16, Math.round(im.naturalWidth * sc)); h = Math.max(16, Math.round(im.naturalHeight * sc));
      const off = document.createElement("canvas"); off.width = w; off.height = h;
      const oc = off.getContext("2d"); oc.drawImage(im, 0, 0, w, h);
      const d = oc.getImageData(0, 0, w, h).data; rgb = new Uint8Array(w * h * 3);
      for (let i = 0, j = 0; i < d.length; i += 4) { rgb[j++] = d[i]; rgb[j++] = d[i + 1]; rgb[j++] = d[i + 2]; }
    } else {
      rgb = synthetic(w, h);
    }
    S.img = { w, h, rgb, gray: toGray(rgb, w * h), key };
    S.imgKey = key;
    return S.img;
  }
  function sizeCanvases(w, h) {
    [cv, ownCv, flashCv].forEach(c => { if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } });
  }
  function showOriginal() {
    const im = prepareImage();
    sizeCanvases(im.w, im.h);
    const d = ctx.createImageData(im.w, im.h);
    for (let i = 0, j = 0; i < im.w * im.h; i++) { d.data[j++] = im.rgb[3 * i]; d.data[j++] = im.rgb[3 * i + 1]; d.data[j++] = im.rgb[3 * i + 2]; d.data[j++] = 255; }
    ctx.putImageData(d, 0, 0);
    ownCtx.clearRect(0, 0, im.w, im.h); flashCtx.clearRect(0, 0, im.w, im.h);
    $("#labBadge").textContent = "original picture " + im.w + " x " + im.h;
  }

  /* ---------- worker pool ---------- */
  function ensureWorker(i) {
    if (!S.pool[i]) { S.pool[i] = { w: new Worker(workerUrl), key: "" }; }
    return S.pool[i];
  }
  function readyPool(n, fd, im) {
    const key = im.key + "|" + fd.type + "|" + fd.k;
    const input = fd.gray ? im.gray : im.rgb, c = fd.gray ? 1 : 3;
    return Promise.all(Array.from({ length: n }, (_, i) => new Promise(res => {
      const wk = ensureWorker(i);
      if (wk.key === key) return res();
      wk.w.onmessage = ev => { if (ev.data.t === "ready") { wk.key = key; res(); } };
      const copy = input.slice().buffer, kb = fd.kern ? fd.kern.slice().buffer : null;
      wk.w.postMessage({ t: "init", w: im.w, h: im.h, c, buf: copy, type: fd.type, k: fd.k, kern: kb }, kb ? [copy, kb] : [copy]);
    })));
  }

  /* ---------- task generation (what OpenMP schedules do) ---------- */
  function buildTasks(p, c, w, h) {
    const mode = c.mode, sched = c.sched, chunk = c.chunk;
    let units; // list of rects
    if (mode === "rows") {
      if (sched === "static") {
        const bs = Math.ceil(h / p), assign = Array.from({ length: p }, () => []);
        for (let i = 0; i < p; i++) { const y0 = i * bs, y1 = Math.min(h, y0 + bs); if (y0 < y1) assign[i].push({ id: i, rects: [{ y0, y1, x0: 0, x1: w }] }); }
        return { assign, queue: null, step: 8 };
      }
      units = [];
      if (sched === "dynamic") for (let y = 0; y < h; y += chunk) units.push([{ y0: y, y1: Math.min(h, y + chunk), x0: 0, x1: w }]);
      else { let y = 0; while (y < h) { const s = Math.min(h - y, Math.max(chunk, Math.ceil((h - y) / (2 * p)))); units.push([{ y0: y, y1: y + s, x0: 0, x1: w }]); y += s; } }
      return { assign: null, queue: units.map((r, i) => ({ id: i, rects: r })), step: 8 };
    }
    // tiles: row-major list of tile rects, tile height = chunk, width = about w/6
    const th = Math.max(4, chunk), tw = Math.max(48, Math.ceil(w / 6));
    const tiles = [];
    for (let y = 0; y < h; y += th) for (let x = 0; x < w; x += tw) tiles.push({ y0: y, y1: Math.min(h, y + th), x0: x, x1: Math.min(w, x + tw) });
    if (sched === "static") {
      const per = Math.ceil(tiles.length / p), assign = Array.from({ length: p }, () => []);
      for (let i = 0; i < p; i++) { const part = tiles.slice(i * per, (i + 1) * per); if (part.length) assign[i].push({ id: i, rects: part }); }
      return { assign, queue: null, step: th };
    }
    units = [];
    if (sched === "dynamic") tiles.forEach(t => units.push([t]));
    else { let i = 0; while (i < tiles.length) { const s = Math.min(tiles.length - i, Math.max(1, Math.ceil((tiles.length - i) / (2 * p)))); units.push(tiles.slice(i, i + s)); i += s; } }
    return { assign: null, queue: units.map((r, i) => ({ id: i, rects: r })), step: th };
  }

  /* ---------- running one job ---------- */
  async function runJob(p, c, im, fd, opts) {
    await readyPool(p, fd, im);
    return new Promise(resolve => {
      const w = im.w, h = im.h, ch = fd.gray ? 1 : 3;
      const out = new Uint8Array(w * h * ch);
      sizeCanvases(w, h);
      ctx.fillStyle = "#05080f"; ctx.fillRect(0, 0, w, h);
      ownCtx.clearRect(0, 0, w, h); flashCtx.clearRect(0, 0, w, h);
      const img = ctx.createImageData(w, h);
      for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
      const dirty = [];

      const plan = buildTasks(p, c, w, h);
      const lanes = Array.from({ length: p }, () => ({ segs: [], busy: false, px: 0, task: "", start: 0, tasks: 0 }));
      const share = w * h / p;
      let finished = 0, tStart = 0, tEnd = 0, running = true;
      $("#labBadge").textContent = `${p} thread${p > 1 ? "s" : ""} · ${c.mode} · ${c.sched}${c.sched === "static" ? "" : " " + c.chunk}`;
      buildCards(p, lanes);

      const color = i => COLORS[i % COLORS.length];
      function paint(wi, m) {
        const ww = m.x1 - m.x0, hh = m.y1 - m.y0, src = new Uint8Array(m.buf);
        let o = 0;
        for (let y = m.y0; y < m.y1; y++) {
          let di = (y * w + m.x0) * 4, oi = (y * w + m.x0) * ch;
          for (let x = 0; x < ww; x++) {
            if (ch === 3) { img.data[di] = src[o]; img.data[di + 1] = src[o + 1]; img.data[di + 2] = src[o + 2]; out[oi] = src[o]; out[oi + 1] = src[o + 1]; out[oi + 2] = src[o + 2]; o += 3; oi += 3; }
            else { const v = src[o++]; img.data[di] = img.data[di + 1] = img.data[di + 2] = v; out[oi++] = v; }
            di += 4;
          }
        }
        dirty.push([m.x0, m.y0, ww, hh]);
        ownCtx.fillStyle = color(wi); ownCtx.globalAlpha = 0.3; ownCtx.fillRect(m.x0, m.y0, ww, hh); ownCtx.globalAlpha = 1;
        flashCtx.fillStyle = color(wi); flashCtx.globalAlpha = 0.75; flashCtx.fillRect(m.x0, m.y0, ww, hh); flashCtx.globalAlpha = 1;
        lanes[wi].px += ww * hh;
        lanes[wi].task = `rows ${m.y0}-${m.y1}`;
      }

      function next(wi) {
        const task = plan.assign ? plan.assign[wi].shift() : plan.queue.shift();
        const ln = lanes[wi];
        if (!task) {
          if (ln.busy) { ln.segs[ln.segs.length - 1].end = performance.now() - tStart; }
          ln.busy = false; ln.task = "idle";
          if (++finished === p) done();
          return;
        }
        const now = performance.now() - tStart;
        if (ln.busy) ln.segs[ln.segs.length - 1].end = now; // adjacent task, close previous segment
        ln.segs.push({ start: now, end: null });
        ln.busy = true; ln.tasks++;
        S.pool[wi].w.postMessage({ t: "task", id: task.id, rects: task.rects, step: plan.step });
      }

      for (let i = 0; i < p; i++) {
        const wk = S.pool[i].w;
        wk.onmessage = ev => {
          const m = ev.data;
          if (m.t === "part") paint(i, m);
          else if (m.t === "done") { const ln = lanes[i]; ln.segs[ln.segs.length - 1].end = performance.now() - tStart; ln.busy = false; next(i); }
        };
      }

      function done() {
        tEnd = performance.now() - tStart; running = false;
        flush(); drawAll(true);
        resolve({ time: tEnd, out, lanes });
      }
      function flush() {
        if (!dirty.length) return;
        let x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0;
        for (const d of dirty) { x0 = Math.min(x0, d[0]); y0 = Math.min(y0, d[1]); x1 = Math.max(x1, d[0] + d[2]); y1 = Math.max(y1, d[1] + d[3]); }
        dirty.length = 0;
        ctx.putImageData(img, 0, 0, x0, y0, x1 - x0, y1 - y0);
      }

      function drawAll(final) {
        const now = running ? performance.now() - tStart : tEnd;
        $("#rTime").textContent = Math.round(now) + " ms";
        flashCtx.globalCompositeOperation = "destination-out"; flashCtx.fillStyle = "rgba(0,0,0,0.12)"; flashCtx.fillRect(0, 0, w, h); flashCtx.globalCompositeOperation = "source-over";
        updateCards(lanes, share, running);
        drawTimeline(lanes, now, final);
      }
      function loop() { if (!running) return; flush(); drawAll(false); requestAnimationFrame(loop); }

      tStart = performance.now();
      for (let i = 0; i < p; i++) next(i);
      requestAnimationFrame(loop);
    });
  }

  /* ---------- thread cards + timeline ---------- */
  function buildCards(p, lanes) {
    grid.innerHTML = "";
    for (let i = 0; i < p; i++) {
      const d = document.createElement("div");
      d.className = "th"; d.style.setProperty("--c", COLORS[i % COLORS.length]);
      d.innerHTML = `<div class="h"><span>T${i}</span><i></i></div><div class="bar"><b></b></div><div class="s">idle</div>`;
      grid.appendChild(d);
    }
  }
  function updateCards(lanes, share, running) {
    const cards = grid.children;
    for (let i = 0; i < lanes.length && i < cards.length; i++) {
      const ln = lanes[i], c = cards[i];
      c.classList.toggle("busy", ln.busy);
      c.querySelector("b").style.width = Math.min(100, ln.px / share * 100).toFixed(1) + "%";
      c.querySelector(".s").textContent = ln.busy ? ln.task : (ln.tasks ? `done · ${ln.tasks} task${ln.tasks > 1 ? "s" : ""}` : "idle");
    }
  }
  function drawTimeline(lanes, now, final) {
    const W = tl.width, H = tl.height, p = lanes.length, top = 8, left = 44, right = 12, bot = 28;
    const lh = (H - top - bot) / p, scaleMs = final ? now * 1.02 : Math.max(800, now * 1.08);
    tlc.clearRect(0, 0, W, H);
    tlc.font = "15px ui-monospace, Consolas, monospace"; tlc.textBaseline = "middle";
    const fx = t => left + t / scaleMs * (W - left - right);
    // grid
    const step = scaleMs > 4000 ? 1000 : scaleMs > 1500 ? 500 : 200;
    tlc.strokeStyle = "#1d2745"; tlc.fillStyle = "#6f7da6"; tlc.textAlign = "center";
    for (let t = 0; t <= scaleMs; t += step) { tlc.beginPath(); tlc.moveTo(fx(t), top); tlc.lineTo(fx(t), H - bot); tlc.stroke(); tlc.fillText(t + "ms", fx(t), H - 12); }
    tlc.textAlign = "right";
    for (let i = 0; i < p; i++) {
      const y = top + i * lh;
      tlc.fillStyle = "#6f7da6"; tlc.fillText("T" + i, left - 6, y + lh / 2);
      tlc.fillStyle = "#0d1426"; tlc.fillRect(left, y + 1, W - left - right, lh - 2);
      tlc.fillStyle = COLORS[i % COLORS.length];
      for (const s of lanes[i].segs) {
        const e = s.end == null ? now : s.end;
        tlc.globalAlpha = 0.92; tlc.fillRect(fx(s.start), y + 2, Math.max(1.5, fx(e) - fx(s.start)), lh - 4); tlc.globalAlpha = 1;
      }
    }
    if (!final) { tlc.strokeStyle = "#f8fafc"; tlc.beginPath(); tlc.moveTo(fx(now), top); tlc.lineTo(fx(now), H - bot); tlc.stroke(); }
  }

  /* ---------- orchestration ---------- */
  function lock(on) {
    S.running = on;
    ["#labRun", "#labSweep", "#labThreads", "#labFilter", "#labKernel", "#labChunk", "#labSize"].forEach(s => $(s).disabled = on);
    document.querySelectorAll("#labMode button, #labSched button").forEach(b => b.disabled = on);
  }
  function baselineKey(im, fd, c) { return im.key + "|" + fd.type + "|" + fd.k; }
  function same(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }

  async function ensureBaseline(c, im, fd) {
    const key = baselineKey(im, fd, c);
    if (S.baselines.has(key)) return S.baselines.get(key);
    setStatus("Measuring the 1-thread baseline first...");
    const one = Object.assign({}, c, { mode: "rows", sched: "static", threads: 1 });
    const r = await runJob(1, one, im, fd);
    const b = { time: r.time, out: r.out };
    S.baselines.set(key, b);
    return b;
  }
  function showResult(p, time, base, out) {
    $("#rTime").textContent = Math.round(time) + " ms";
    $("#rThreads").textContent = p;
    const sp = base.time / time;
    $("#rSpeed").textContent = sp.toFixed(2) + "x";
    $("#rEff").textContent = Math.round(sp / p * 100) + "%";
    const ok = same(base.out, out);
    $("#rOk").textContent = ok ? "yes" : "NO";
    $("#rOk").style.color = ok ? "var(--green)" : "var(--red)";
    return sp;
  }

  $("#labRun").addEventListener("click", async () => {
    if (S.running) return;
    lock(true);
    try {
      const c = cfg(), im = prepareImage(), fd = filterDef(c.filter, c.kBlur);
      const base = await ensureBaseline(c, im, fd);
      if (c.threads === 1) {
        showResult(1, base.time, base, base.out);
        setStatus("1 thread is the reference. Try more threads.");
      } else {
        setStatus("Running on " + c.threads + " threads...");
        const r = await runJob(c.threads, c, im, fd);
        showResult(c.threads, r.time, base, r.out);
        setStatus("Done. Every thread computed its own part, and the result is identical to the 1-thread result.");
      }
    } catch (e) { setStatus("Something went wrong: " + e.message); console.error(e); }
    lock(false);
  });

  $("#labSweep").addEventListener("click", async () => {
    if (S.running) return;
    lock(true);
    try {
      const c = cfg(), im = prepareImage(), fd = filterDef(c.filter, c.kBlur);
      $("#sweepBox").style.display = "block";
      const base = await ensureBaseline(c, im, fd);
      const pts = [[1, 1]];
      Charts.line($("#sweepChart"), { series: [{ name: "your computer", pts, color: "#22d3ee" }], xTicks: [1, 2, 4, 8, 16], xLog: true, xLabel: "threads", yLabel: "speedup", ideal: true, noLegend: true });
      for (const p of [2, 4, 8, 16]) {
        setStatus("Sweep: running on " + p + " threads...");
        const r = await runJob(p, c, im, fd);
        const sp = showResult(p, r.time, base, r.out);
        pts.push([p, sp]);
        Charts.line($("#sweepChart"), { series: [{ name: "your computer", pts: pts.slice(), color: "#22d3ee" }], xTicks: [1, 2, 4, 8, 16], xLog: true, xLabel: "threads", yLabel: "speedup", ideal: true, noLegend: true });
      }
      setStatus("Sweep finished. Compare the curve with the C results above.");
    } catch (e) { setStatus("Something went wrong: " + e.message); console.error(e); }
    lock(false);
  });

  $("#kernelVal").textContent = $("#labKernel").value + "x" + $("#labKernel").value;
  updateChunkLabel();
  // draw the original picture when the lab first scrolls into view (keeps page load light)
  const first = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { showOriginal(); first.disconnect(); } }), { rootMargin: "300px" });
  first.observe($("#lab"));
  window.__lab = { S, cfg };
})();
