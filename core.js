// 垃圾車提醒：判斷邏輯（不碰畫面，瀏覽器和 node 測試共用）
(function (root) {
  "use strict";
  const TZ = 8 * 3600000, DAY = 86400000, MIN = 60000;
  const WD = ["", "一", "二", "三", "四", "五", "六", "日"];
  const p2 = (n) => String(n).padStart(2, "0");

  // ---------- 日期時間（一律用台灣時間，不管手機設在哪個時區） ----------
  function tp(ms) {
    const d = new Date(ms + TZ);
    return { key: d.toISOString().slice(0, 10), wd: d.getUTCDay() || 7, min: d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 };
  }
  const keyMs = (key) => Date.parse(key + "T00:00:00Z") - TZ;
  const addDays = (key, n) => tp(keyMs(key) + n * DAY).key;
  const wdOf = (key) => tp(keyMs(key)).wd;
  const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
  const carMs = (t) => /^\d{8}T\d{6}$/.test(t)
    ? Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8), +t.slice(9, 11), +t.slice(11, 13), +t.slice(13, 15)) - TZ : 0;
  function clock(min) { // 969 → { ap: "下午", t: "4:09" }
    min = Math.round(min);
    const h = Math.floor(min / 60), m = min % 60;
    const ap = h < 12 ? "早上" : h < 13 ? "中午" : h < 18 ? "下午" : "晚上";
    return { ap, t: (h > 12 ? h - 12 : h) + ":" + p2(m) };
  }
  const clockText = (min) => { const c = clock(min); return c.ap + " " + c.t; };
  const dateText = (key) => +key.slice(5, 7) + "月" + +key.slice(8) + "日";
  const wdText = (key) => "星期" + WD[wdOf(key)];

  // ---------- 某一天的安排 ----------
  // 回傳 kind：go 照班表、fixed 改定點、shift 改時間、stop 停收、rest 平常就不收、unknown 還沒公布
  function dayPlan(key, place, hol) {
    const h = (hol && hol.days[key]) || null, p = place.point, wd = wdOf(key), t = p.t[wd - 1];
    const base = { key, name: h ? h.name : "", note: (h && h.note) || "", src: (h && h.src) || "" };
    if (h && h.st === "fixed") {
      const f = place.fixed;
      return f ? { ...base, kind: "fixed", min: toMin(f.s), end: toMin(f.e), where: f.n, fixed: f } : { ...base, kind: "fixed", where: "" };
    }
    if (h && h.st === "stop") return { ...base, kind: "stop" };
    if (h && h.st === "unknown") return { ...base, kind: "unknown" };
    if (!t) return { ...base, kind: "rest" };
    const go = { ...base, kind: "go", min: toMin(t), where: p.n, recycle: p.r[wd - 1] === "1" };
    if (h && h.st === "shift") return { ...go, kind: "shift", min: go.min + h.shift };
    return go;
  }
  function nextPlan(key, place, hol) { // 之後第一個「有收」或「還沒公布」的日子
    for (let i = 1; i <= 10; i++) {
      const d = dayPlan(addDays(key, i), place, hol);
      if (d.kind !== "rest" && d.kind !== "stop") return d;
    }
    return null;
  }

  // ---------- 路線：同一台車、同一天、中間沒有休息超過 30 分鐘的那一段 ----------
  function runOf(point, wd, points) {
    if (!point.t[wd - 1]) return [];
    const all = points.filter((q) => q.c === point.c && q.t[wd - 1])
      .map((q) => ({ id: q.id, n: q.n, min: toMin(q.t[wd - 1]) })).sort((a, b) => a.min - b.min);
    let run = [], hit = false;
    for (const q of all) {
      if (run.length && q.min - run[run.length - 1].min >= 30) { if (hit) break; run = []; }
      run.push(q);
      if (q.id === point.id) hit = true;
    }
    return hit ? run : [];
  }

  // ---------- 從一台車的多次回報，看它走到哪、晚幾分鐘 ----------
  const lastWord = (s) => String(s || "").trim().split(/\s+/).pop();
  function follow(obs, run, day0) {
    const at = new Map();
    run.forEach((q, i) => { if (!at.has(q.n)) at.set(q.n, i); });
    let last = null, count = 0;
    for (const o of obs) {
      const i = at.get(lastWord(o.loc));
      if (i === undefined || o.v > 10) continue; // 行駛中會標到路過的點
      const min = (o.ms - day0) / MIN, late = min - run[i].min;
      if (late < -12 || late > 30) continue;
      if (last) { // 誤差突然跳動、或往回跳很多的，不採用
        const gap = min - last.min;
        if (late - last.late > gap + 3 || last.late - late > 8 || i < last.i - 3) continue;
      }
      last = { i, late, min, ms: o.ms, loc: o.loc, weak: !last && late > 20 };
      count++;
    }
    return last && { ...last, count };
  }

  const STALE = 12 * MIN; // 正常每 5 分鐘一批，超過 12 分鐘就不可信

  // 平常日：hist = { 車號: [{ms, loc, x, y, v}…依時間排序] }
  // lead：估計剩幾分鐘以內算「快到了」
  function track(now, place, plan, points, hist, knownCars, lead = 10) {
    const n = tp(now), day0 = keyMs(n.key), run = runOf(place.point, n.wd, points);
    const ti = run.findIndex((q) => q.id === place.point.id), left = plan.min - n.min;
    const recent = (c) => (hist[c] || []).filter((o) => o.ms >= day0 && o.ms <= now + 2 * MIN);
    if (ti < 0) return { s: left > 0 ? "wait" : "over" };

    let car = place.point.c, obs = recent(car), f = follow(obs, run, day0);
    let fresh = obs.length > 0 && now - obs[obs.length - 1].ms < STALE;
    if (!f || now - f.ms > 20 * MIN) { // 平常的車沒出來：找沿同一條路線走的別台車
      let best = null;
      for (const c of Object.keys(hist)) {
        if (c === car) continue;
        const o = recent(c); if (!o.length || now - o[o.length - 1].ms > STALE) continue;
        const g = follow(o, run, day0);
        if (!g || g.weak || (knownCars.has(c) && g.count < 2)) continue; // 別條路線的車只是路過
        if (!best || g.count > best.f.count || (g.count === best.f.count && g.ms > best.f.ms)) best = { c, o, f: g };
      }
      if (best) { car = best.c; obs = best.o; f = best.f; fresh = true; }
    }

    const head = obs[obs.length - 1];
    const seen = head && fresh ? { loc: lastWord(head.loc), age: Math.max(0, (now - head.ms) / MIN) } : {};
    if (f && !f.weak) {
      const eta = plan.min + f.late, more = eta - n.min, base = { late: f.late, eta, more, car, ...seen };
      if (f.i > ti) return { s: "passed", ...base };
      if (f.i === ti) { // 停車後 3 分鐘內算「到了」；班表排在這站停比較久的，最多等 7 分鐘
        const stay = ti + 1 < run.length ? Math.min(7, Math.max(3, run[ti + 1].min - run[ti].min)) : 3;
        return { s: n.min - f.min <= stay ? "here" : "passed", ...base };
      }
      if (n.min > eta + 25) return { s: "over", ...base };
      if (!fresh) return { s: left <= 10 ? "lostnow" : "lost", ...base };
      return { s: more <= -2 ? "due" : more <= lead ? "near" : "coming", ...base }; // due：照推算應該到了，但還沒收到新的回報
    }
    if (left > 10) return { s: "wait", ...seen };
    if (left < -30) return { s: "over" };
    return { s: "lostnow" }; // 時間快到了，但看不出車子在哪
  }

  // 定點收運：每次假日換不同的車，只看有沒有車停在點上
  const dist = (ax, ay, bx, by) => Math.hypot((ax - bx) * 101500, (ay - by) * 110800);
  function trackFixed(now, plan, hist) {
    const n = tp(now), f = plan.fixed;
    if (plan.min === undefined) return { s: "wait" };
    if (n.min > plan.end + 10) return { s: "over" };
    if (f && f.x && n.min > plan.min - 15) {
      for (const c of Object.keys(hist)) {
        const o = hist[c][hist[c].length - 1];
        if (o && now - o.ms < 8 * MIN && o.v <= 5 && dist(o.x, o.y, f.x, f.y) < 100 && (o.ms - keyMs(n.key)) / MIN > plan.min - 15)
          return { s: "here", car: c, age: Math.max(0, (now - o.ms) / MIN) };
      }
    }
    if (n.min >= plan.end) return { s: "over" };
    return { s: plan.min - n.min <= 15 ? "soon" : "wait" };
  }

  // 把一次讀到的全部車子併進歷史；只留最近 90 分鐘，太舊的回報不收
  function merge(hist, rows, now) {
    for (const r of rows) {
      const ms = carMs(r.time);
      if (!ms || now - ms > 90 * MIN || ms > now + 5 * MIN) continue;
      const a = (hist[r.car] ||= []);
      if (a.length && a[a.length - 1].ms >= ms) continue;
      a.push({ ms, loc: r.location, x: +r.X, y: +r.Y, v: +(r.SpeedValue ?? r.v ?? 0) });
    }
    for (const c of Object.keys(hist)) {
      hist[c] = hist[c].filter((o) => now - o.ms <= 90 * MIN);
      if (!hist[c].length) delete hist[c];
    }
    return hist;
  }

  const api = { tp, keyMs, addDays, wdOf, toMin, carMs, clock, clockText, dateText, wdText, dayPlan, nextPlan, runOf, follow, track, trackFixed, merge, dist, lastWord };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.GT = api;
})(typeof self !== "undefined" ? self : this);
