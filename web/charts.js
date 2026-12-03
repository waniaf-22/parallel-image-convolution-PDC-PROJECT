/* tiny SVG chart helpers (no libraries) */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const tip = () => document.getElementById("tip");
  const PALETTE = ["#22d3ee", "#a78bfa", "#fbbf24", "#34d399", "#f472b6", "#f87171", "#60a5fa", "#fb923c"];

  function niceMax(v) {
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / p;
    const m = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
    return m * p;
  }
  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function showTip(html, x, y) {
    const t = tip();
    t.innerHTML = html;
    t.classList.add("on");
    const w = t.offsetWidth, h = t.offsetHeight;
    let left = x + 16, top = y + 12;
    if (left + w > window.innerWidth - 8) left = x - w - 16;
    if (top + h > window.innerHeight - 8) top = y - h - 12;
    t.style.left = left + "px"; t.style.top = top + "px";
  }
  function hideTip() { tip().classList.remove("on"); }

  function frame(host, W, H, m) {
    host.innerHTML = "";
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart-svg" }, host);
    return svg;
  }

  function legend(host, items) {
    const d = document.createElement("div");
    d.className = "legend";
    d.innerHTML = items.map(i => `<span><i style="background:${i.color}"></i>${i.name}</span>`).join("");
    host.appendChild(d);
  }

  /* opts: series [{name,color,pts:[[x,y]],dashed,width}], xTicks, xLog, xLabel, yLabel, yMax, ideal, fmt, yTickFmt */
  function line(host, o) {
    const W = 640, H = 360, m = { l: 54, r: 18, t: 14, b: 46 };
    const svg = frame(host, W, H, m);
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const xs = o.xTicks;
    const fx = o.xLog
      ? x => m.l + (Math.log2(x) - Math.log2(xs[0])) / (Math.log2(xs[xs.length - 1]) - Math.log2(xs[0])) * iw
      : x => m.l + (x - xs[0]) / (xs[xs.length - 1] - xs[0]) * iw;
    let ymax = o.yMax;
    if (!ymax) {
      let mx = 0;
      o.series.forEach(s => s.pts.forEach(p => mx = Math.max(mx, p[1])));
      if (o.ideal) mx = Math.max(mx, xs[xs.length - 1]);
      ymax = niceMax(mx * 1.05);
    }
    const ymin = o.yMin || 0;
    const fy = y => m.t + ih - (y - ymin) / (ymax - ymin) * ih;

    const g = el("g", { class: "grid" }, svg);
    const nt = 5;
    for (let i = 0; i <= nt; i++) {
      const v = ymin + (ymax - ymin) * i / nt;
      el("line", { x1: m.l, x2: W - m.r, y1: fy(v), y2: fy(v) }, g);
      const t = el("text", { x: m.l - 8, y: fy(v) + 4, "text-anchor": "end" }, svg);
      t.textContent = (o.yTickFmt || (v => +v.toFixed(2)))(v);
    }
    xs.forEach(x => {
      const t = el("text", { x: fx(x), y: H - m.b + 18, "text-anchor": "middle" }, svg);
      t.textContent = (o.xTickFmt || (v => v))(x);
    });
    if (o.xLabel) { const t = el("text", { x: m.l + iw / 2, y: H - 6, "text-anchor": "middle" }, svg); t.textContent = o.xLabel; }
    if (o.yLabel) { const t = el("text", { x: 14, y: m.t + ih / 2, "text-anchor": "middle", transform: `rotate(-90 14 ${m.t + ih / 2})` }, svg); t.textContent = o.yLabel; }
    el("line", { x1: m.l, x2: W - m.r, y1: fy(ymin), y2: fy(ymin), stroke: "#3a4a7a" }, svg);

    if (o.ideal) {
      el("path", { d: `M${fx(xs[0])},${fy(xs[0])} L${fx(xs[xs.length - 1])},${fy(xs[xs.length - 1])}`, stroke: "#6f7da6", "stroke-dasharray": "5 5", fill: "none", "stroke-width": 1.2 }, svg);
    }
    o.series.forEach((s, i) => {
      s.color = s.color || PALETTE[i % PALETTE.length];
      const pts = s.pts.filter(p => p[1] != null);
      const d = pts.map((p, j) => (j ? "L" : "M") + fx(p[0]).toFixed(1) + "," + fy(p[1]).toFixed(1)).join(" ");
      const path = el("path", { d, fill: "none", stroke: s.color, "stroke-width": s.width || 2.6, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
      if (s.dashed) path.setAttribute("stroke-dasharray", "6 4");
      // draw-in animation
      try {
        const len = path.getTotalLength();
        path.style.strokeDasharray = s.dashed ? "6 4" : len;
        if (!s.dashed) { path.style.strokeDashoffset = len; path.getBoundingClientRect(); path.style.transition = "stroke-dashoffset .9s ease"; path.style.strokeDashoffset = 0; }
      } catch (e) { /* ignore */ }
      pts.forEach(p => el("circle", { cx: fx(p[0]), cy: fy(p[1]), r: 3.6, fill: "#0a0e1a", stroke: s.color, "stroke-width": 2 }, svg));
    });

    // hover
    const guide = el("line", { y1: m.t, y2: fy(ymin), stroke: "#8ea0d0", "stroke-width": 1, opacity: 0 }, svg);
    const hit = el("rect", { x: m.l, y: m.t, width: iw, height: ih, fill: "transparent" }, svg);
    hit.addEventListener("mousemove", ev => {
      const r = svg.getBoundingClientRect();
      const px = (ev.clientX - r.left) / r.width * W;
      let best = xs[0], bd = 1e9;
      xs.forEach(x => { const d = Math.abs(fx(x) - px); if (d < bd) { bd = d; best = x; } });
      guide.setAttribute("x1", fx(best)); guide.setAttribute("x2", fx(best)); guide.setAttribute("opacity", 1);
      const fmt = o.fmt || (v => v.toFixed(2));
      let html = `<b>${o.xLabel ? o.xLabel + " " : ""}${(o.xTickFmt || (v => v))(best)}</b>`;
      o.series.forEach(s => {
        const p = s.pts.find(q => q[0] === best);
        if (p && p[1] != null) html += `<div><span style="color:${s.color}">&#9679;</span> ${s.name}: <b>${fmt(p[1])}</b></div>`;
      });
      if (o.ideal) html += `<div style="color:#8ea0d0">ideal: ${best}</div>`;
      showTip(html, ev.clientX, ev.clientY);
    });
    hit.addEventListener("mouseleave", () => { guide.setAttribute("opacity", 0); hideTip(); });
    if (!o.noLegend) legend(host, o.series.map(s => ({ name: s.name, color: s.color })));
  }

  /* groups [{label, bars:[{name,color,value,note}]}] */
  function bars(host, o) {
    const W = 640, H = 360, m = { l: 54, r: 18, t: 14, b: 56 };
    const svg = frame(host, W, H, m);
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    let mx = 0;
    o.groups.forEach(g => g.bars.forEach(b => mx = Math.max(mx, b.value)));
    const ymax = o.yMax || niceMax(mx * 1.1);
    const fy = v => m.t + ih - v / ymax * ih;
    const gr = el("g", { class: "grid" }, svg);
    for (let i = 0; i <= 5; i++) {
      const v = ymax * i / 5;
      el("line", { x1: m.l, x2: W - m.r, y1: fy(v), y2: fy(v) }, gr);
      const t = el("text", { x: m.l - 8, y: fy(v) + 4, "text-anchor": "end" }, svg);
      t.textContent = (o.yTickFmt || (v => +v.toFixed(2)))(v);
    }
    if (o.yLabel) { const t = el("text", { x: 14, y: m.t + ih / 2, "text-anchor": "middle", transform: `rotate(-90 14 ${m.t + ih / 2})` }, svg); t.textContent = o.yLabel; }
    const gw = iw / o.groups.length;
    const names = [];
    o.groups.forEach((g, gi) => {
      const bw = Math.min(46, (gw * 0.78) / g.bars.length);
      const x0 = m.l + gi * gw + (gw - bw * g.bars.length) / 2;
      g.bars.forEach((b, bi) => {
        if (!names.find(n => n.name === b.name)) names.push({ name: b.name, color: b.color });
        const x = x0 + bi * bw, y = fy(b.value), h = fy(0) - y;
        const r = el("rect", { x: x + 1, y: fy(0), width: bw - 2, height: 0, rx: 4, fill: b.color }, svg);
        requestAnimationFrame(() => { r.style.transition = "all .7s cubic-bezier(.2,.8,.2,1)"; r.setAttribute("y", y); r.setAttribute("height", h); });
        r.addEventListener("mousemove", ev => showTip(`<b>${g.label}</b><div><span style="color:${b.color}">&#9679;</span> ${b.name}: <b>${(o.fmt || (v => v.toFixed(2)))(b.value)}</b></div>${b.note ? `<div style="color:#8ea0d0">${b.note}</div>` : ""}`, ev.clientX, ev.clientY));
        r.addEventListener("mouseleave", hideTip);
      });
      const t = el("text", { x: m.l + gi * gw + gw / 2, y: H - m.b + 18, "text-anchor": "middle" }, svg);
      t.textContent = g.label;
    });
    el("line", { x1: m.l, x2: W - m.r, y1: fy(0), y2: fy(0), stroke: "#3a4a7a" }, svg);
    if (!o.noLegend) legend(host, names);
  }

  window.Charts = { line, bars, PALETTE, showTip, hideTip };
})();
