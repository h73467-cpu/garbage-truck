// 垃圾車提醒：畫面。判斷邏輯在 core.js
"use strict";
const APP_VERSION = "2027-01-01.4"; // 發新版時和 sw.js 的 VERSION 一起改
const CARS_URL = "https://newdatacenter.taichung.gov.tw/api/v1/no-auth/resource.download?rid=c923ad20-2ec6-43b9-b3ab-54527e99f7bc";
const $view = document.getElementById("view"), $bars = document.getElementById("bars");

// ---------- 小工具 ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem("gt." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("gt." + k, JSON.stringify(v)); } catch { /* 無痕模式存不了也照常用 */ } },
};
// h("button", {class, onclick}, 子元素…)：文字一律當文字放，不會被當成 HTML
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v !== null && v !== undefined) e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
async function getJson(url, ms, c = new AbortController()) {
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return JSON.parse((await r.text()).replace(/^\ufeff/, ""));
  } finally { clearTimeout(t); }
}

// ---------- 狀態 ----------
let points = [], hol = null, built = "", byId = new Map(), known = new Set(); // points、byId：目前地點那一區的班表
let areas = [];          // 29 區的目錄：名稱、檔名、清潔隊電話、範圍
const packs = new Map(); // 已經下載的區 → { points, built, byId }
const HOME = "西屯區";   // 第一版只有西屯區，當時存下的地點沒有寫區
let screen = "main", hist = {}, carsAt = 0, carsOk = 0, carsFail = false;
let polling = null, eager = true; // polling：正在抓的那一次；eager：剛打開，第一次抓不到就馬上再試一次
let preview = null; // 試看：{ now, demo }
let here = null;    // 這次定位的結果，只放在記憶體，不儲存
const now = () => (preview ? preview.now : Date.now());

function place() { // 目前選的地點；班表更新後用代號重新找
  const s = store.get("place", null);
  if (!s) return null;
  const a = s.a || HOME, p = byId.get(s.id) || points.find((q) => q.n === s.point.n) || s.point;
  return { a, point: p, fixed: (fixedOf(a) || []).find((f) => f.n === s.fixed) || null };
}
// 假日定點表：核對好一區才放一區，還沒有的回傳 null
const fixedOf = (a) => (a === HOME ? hol.fixed : (hol.areas && hol.areas[a]) || null);
const areaOf = (a) => areas.find((x) => x.a === a) || { a, tel: "" };
async function getArea(a, again) { // 下載一區的班表；下載過就不再抓，除非要重新整理
  if (!packs.has(a) || again) {
    const x = await getJson(`data/${areaOf(a).f}.json`, 20000);
    for (const p of x.points) p.a = a;
    packs.set(a, { ...x, byId: new Map(x.points.map((p) => [p.id, p])) });
  }
  return packs.get(a);
}
function useArea() { // 主畫面改用目前地點那一區；還沒下載完時，先用手機裡存的那一個地點
  const s = store.get("place", null), k = s && packs.get(s.a || HOME);
  points = k ? k.points : []; byId = k ? k.byId : new Map(); built = k ? k.built : "";
}
async function syncArea() {
  useArea();
  const s = store.get("place", null); if (!s || packs.has(s.a || HOME)) return;
  try { await getArea(s.a || HOME); } catch { return; } // 沒網路：照手機裡存的時間顯示
  useArea(); if (screen === "main" || screen === "places") render();
}

// ---------- 主畫面 ----------
function hero(cls, ...kids) { return h("section", { class: "hero " + cls }, ...kids); }
function timeBlock(min) { const c = GT.clock(min); return [h("div", { class: "ap" }, c.ap), h("div", { class: "time" }, c.t)]; }
const lateText = (n) => (n >= 3 ? `車子目前晚約 ${Math.round(n)} 分鐘` : n <= -3 ? `車子目前早約 ${Math.round(-n)} 分鐘` : "車子目前準時");
// 市府每 5 分鐘才回報一次，所以只分 15、10、5 分鐘和「快到了」，不逐分倒數
const roughMin = (m) => (m > 12.5 ? 15 : m > 7.5 ? 10 : m > 2.5 ? 5 : 0);
function roadPic(more) { // 車子離收運點還有幾分鐘的圖；車子位置是推算的
  const left = Math.min(15, Math.max(0, more)), n = roughMin(more);
  return h("div", { class: "road", role: "img", "aria-label": n ? `車子大約 ${n} 分鐘後到` : "車子快到您這裡了" },
    h("div", { class: "line" }, h("span", { class: "done", style: `width:${(15 - left) / 15 * 100}%` }), [0, 1, 2].map((i) => h("i", { style: `left:${i * 100 / 3}%` })), h("span", { class: "home" }), h("span", { class: "truck", style: `left:${(15 - left) / 15 * 100}%` })),
    h("div", { class: "ticks" }, ["15分", "10分", "5分", "您這裡"].map((t, i) => h("span", { style: `left:${i * 100 / 3}%` }, t))));
}
const LEADS = [5, 10, 15], lead = () => (LEADS.includes(store.get("lead", 10)) ? store.get("lead", 10) : 10);
function planText(d) {
  if (d.kind === "unknown") return "還沒公布";
  if (d.kind === "stop") return "不收垃圾";
  if (d.kind === "rest") return "不收垃圾（平常就不收）";
  if (d.min === undefined) return "改在固定地點收";
  return GT.clockText(d.min) + (d.kind === "fixed" ? " 到 " + GT.clock(d.end).t : "");
}

function goHero(plan, r) {
  const where = h("div", { class: "where" }, plan.where), shift = plan.kind === "shift";
  const recycle = h("div", { class: "state" }, plan.recycle ? "今天也收回收" : "今天不收回收");
  switch (r.s) {
    case "here": return hero("go hurry", h("div", { class: "say" }, "車子到了"), h("div", { class: "say sub" }, "請趕快下樓"), roadPic(0), where);
    case "near": {
      const n = roughMin(r.more);
      return hero(n > 5 ? "go" : "go hurry", h("div", { class: "say" }, n ? `約 ${n} 分鐘到` : "車子快到了"), h("div", { class: "say sub" }, n > 5 ? "可以慢慢準備" : "請現在下樓"), roadPic(r.more), where);
    }
    case "due": return hero("warn", h("div", { class: "say" }, "車子應該到了"), where, h("div", { class: "state" }, "沒看到車的話，可能剛過去，請再等幾分鐘看看"));
    case "lostnow": return hero("warn", h("div", { class: "say" }, "時間到了，請下樓等"), ...timeBlock(plan.min), where, h("div", { class: "state" }, "查不到車子位置，請照班表時間。車子常會晚 10 到 20 分鐘。"));
    case "passed": return hero("off", h("div", { class: "say" }, "車子可能", h("br"), "已經過了"), where);
    case "over": return hero("off", h("div", { class: "say" }, "今天應該收過了"), h("div", { class: "state" }, `${GT.clockText(plan.min)}　${plan.where}`));
  }
  const line = r.s === "coming" ? [h("div", { class: "state" }, lateText(r.late)), h("div", { class: "state" }, `大約 ${GT.clock(r.eta).t} 以後到`)]
    : r.s === "lost" ? h("div", { class: "state" }, "查不到車子位置，請照班表時間下樓") : null;
  return hero(shift ? "warn" : "", h("div", { class: "say" }, shift ? `今天${plan.name}，改時間` : "今天有收垃圾"), ...timeBlock(plan.min), where, line || recycle, plan.note && h("div", { class: "state" }, plan.note));
}
// 和平區不在環保局的定點表裡，不知道假日收不收
const noFixed = (a) => (a === "和平區" ? "收運可能不一樣" : "改時間、改地點");
const areaNote = (a) => { const t = hol.areaNotes && hol.areaNotes[a]; return t && h("div", { class: "state" }, t); }; // 例：北屯區假日不收回收
const official = () => h("a", { href: hol.src, target: "_blank", rel: "noopener" }, "看環保局公告");
function fixedHero(plan, r) {
  const a = place().a;
  if (plan.min === undefined && !fixedOf(a)) return hero("warn", h("div", { class: "say" }, `今天${plan.name}`), h("div", { class: "say" }, noFixed(a)), h("div", { class: "state" }, telText()), official());
  if (plan.min === undefined) return hero("warn", h("div", { class: "say" }, `今天${plan.name}，改地點收`), h("button", { class: "btn main", onclick: () => go("fixed") }, "選假日的地點"));
  const range = h("div", { class: "state" }, `${GT.clock(plan.min).t} 到 ${GT.clock(plan.end).t}`), where = h("div", { class: "where" }, plan.where);
  if (r.s === "over") return hero("off", h("div", { class: "say" }, "今天已經收過了"), h("div", { class: "state" }, `${plan.name}：${planText(plan)}`), where);
  if (r.s === "here") return hero("go", h("div", { class: "say" }, "車子到了"), h("div", { class: "say" }, "請趕快過去"), where, range);
  if (r.s === "soon") return hero("go", h("div", { class: "say" }, "時間快到了"), h("div", { class: "say" }, "請準備出門"), where, range);
  return hero("warn", h("div", { class: "say" }, `今天${plan.name}`), h("div", { class: "say" }, "改時間、改地點"), ...timeBlock(plan.min), h("div", { class: "state" }, `到 ${GT.clock(plan.end).t} 為止`), where, areaNote(a));
}

let green = ""; // 已經變綠色的那一天＋地點：推算來回跳一兩分鐘時，不要又變回白色
function current(pl) {
  const key = GT.tp(now()).key, plan = GT.dayPlan(key, pl, hol);
  let r = { s: "wait" };
  if (plan.kind === "go") {
    const tag = key + pl.point.id;
    r = GT.track(now(), pl, plan, points, hist, known, lead() + (green === tag ? 3 : 0));
    if (!preview) green = r.s === "near" ? tag : r.s === "coming" ? "" : green;
  }
  else if (plan.kind === "fixed") r = GT.trackFixed(now(), plan, hist);
  else if (plan.kind === "shift") r = { s: GT.tp(now()).min > plan.min + 60 ? "over" : "wait" };
  if (preview && preview.demo) r = { s: preview.demo, more: preview.more, late: 9, eta: plan.min + 9 };
  return { key, plan, r };
}

function laterBox(pl, key) { // 錯過時：附近今天還有哪裡會來
  const p = pl.point, wd = GT.wdOf(key), n = GT.tp(now()).min;
  if (!p.x) return null;
  const best = {};
  for (const q of points) {
    const t = q.t[wd - 1]; if (!t || !q.x || q.id === p.id) continue;
    const d = GT.dist(p.x, p.y, q.x, q.y), m = GT.toMin(t);
    if (d > 350 || m < n + 5) continue;
    const k = q.c + (m < 1050 ? "a" : "b");
    if (!best[k] || d < best[k].d) best[k] = { q, d, m };
  }
  const l = Object.values(best).sort((a, b) => a.m - b.m).slice(0, 3);
  if (!l.length) return null;
  return h("div", { class: "box" }, h("b", {}, "今天附近還有："), ...l.map((o) => h("p", {}, `${GT.clockText(o.m)}　${o.q.n}（約 ${Math.max(10, Math.round(o.d / 10) * 10)} 公尺）`)));
}

function tomorrowBox(pl, key) {
  const k = GT.addDays(key, 1), d = GT.dayPlan(k, pl, hol);
  if (d.name) {
    const text = d.kind === "fixed" && !fixedOf(pl.a) ? [h("b", {}, `明天${d.name}，${noFixed(pl.a)}`), h("p", {}, telText()), official()]
      : d.kind === "fixed" ? [h("b", {}, `明天${d.name}，改時間、改地點`), h("p", {}, planText(d)), h("p", {}, d.where)]
      : d.kind === "stop" ? [h("b", {}, `明天${d.name}不收垃圾`), h("p", {}, "今天記得倒")]
      : d.kind === "shift" ? [h("b", {}, `明天${d.name}，時間不一樣`), h("p", {}, planText(d)), h("p", {}, d.where), d.note]
      : d.kind === "unknown" ? [h("b", {}, `明天${d.name}`), h("p", {}, "收不收還沒公布，今天有收的話請先倒"), h("p", {}, telText())] : null;
    if (text) return h("div", { class: "box warn" }, ...text);
  }
  const n = GT.nextPlan(key, pl, hol);
  if (!n) return null;
  const when = n.key === k ? "明天有收，" : (d.kind === "rest" ? `明天不收，下次 ${GT.wdText(n.key)}` : `下次 ${GT.wdText(n.key)}`);
  if (n.kind === "fixed" && n.min === undefined) return h("p", { class: "soft" }, `${when}（${n.name}）${noFixed(pl.a)}`);
  return h("p", { class: "soft" }, n.kind === "unknown" ? `${when}（${n.name}）還沒公布` : `${when}${n.name ? "（" + n.name + "）" : ""} ${GT.clockText(n.min)}`);
}
const telText = () => { const a = place().a, t = areaOf(a).tel.replace("-", "\u2011"); /* 不斷行的連字號 */ return t ? `可打 1999 或${a}清潔隊 ${t} 詢問` : "可打 1999 詢問"; };

function mainScreen() {
  const pl = place(), { key, plan, r } = current(pl), sp = hol.spring;
  const showSpring = key >= sp.show && key <= sp.to;
  let card;
  if (plan.kind === "go" || plan.kind === "shift") card = goHero(plan, r);
  else if (plan.kind === "fixed") card = fixedHero(plan, r);
  else if (plan.kind === "unknown") card = hero("warn", h("div", { class: "say" }, `今天${plan.name}`), h("div", { class: "say" }, "收不收還沒公布"), h("div", { class: "state" }, telText()));
  else card = hero("off", h("div", { class: "say" }, plan.name ? `今天${plan.name}` : ""), h("div", { class: "say" }, "今天不收垃圾"));
  return [
    h("p", { class: "date" }, `${GT.dateText(key)}　${GT.wdText(key)}`), card,
    (r.s === "passed" || r.s === "over") && plan.kind === "go" && laterBox(pl, key),
    tomorrowBox(pl, key),
    showSpring && h("button", { class: "btn main", onclick: () => go("spring") }, "春節時間不一樣，看整個春節"),
    wantCars() && h("p", { class: "soft small seen" }, carsText()),
    h("div", { class: "row" }, h("button", { class: "btn", onclick: () => go("places") }, "換地點"), h("button", { class: "btn", onclick: () => go("settings") }, "設定")),
  ];
}

// ---------- 選地點 ----------
const usual = (p) => { // 清單上顯示的時間：有收的第一天
  const today = p.t[GT.tp(now()).wd - 1], t = today || p.t.find(Boolean);
  return GT.clockText(GT.toMin(t));
};
function pointItem(p, extra) {
  return h("button", { class: "item", onclick: () => choose(p) }, h("span", { class: "t" }, p.n), h("span", { class: "s" }, `${usual(p)}${extra ? "　" + extra : ""}`));
}
const meters = (d) => (d < 1000 ? `約 ${Math.max(10, Math.round(d / 10) * 10)} 公尺` : `約 ${(d / 1000).toFixed(1)} 公里`);
const backBtn = (to) => h("button", { class: "back", onclick: () => go(to) }, "‹ 回上一頁");

function startScreen() {
  return [
    linkMsg && h("div", { class: "box warn" }, linkMsg),
    h("h1", {}, "您平常在哪裡倒垃圾？"),
    h("p", { class: "soft" }, "選一次就好，之後打開就看到幾點、在哪裡。臺中市 29 區都可以找。"),
    h("button", { class: "btn main", onclick: locate }, "找我附近的收運點"),
    h("button", { class: "btn", onclick: openRoads }, "用路名找"),
    h("p", { class: "soft small" }, "只在您按下「找我附近」時定位一次。位置只在手機裡計算，不會傳出去，也不會存起來。"),
    !standalone() && h("div", { class: "box" }, h("p", {}, "想放在手機主畫面嗎？"), h("button", { class: "back", onclick: () => go("install") }, "看怎麼加 ›")),
  ];
}
function placesScreen() {
  const cur = store.get("place", null), list = store.get("recent", []);
  return [
    backBtn("main"), h("h1", {}, "換地點"),
    h("p", { class: "soft" }, "用過的地點會留在這裡，按一下就換過去。"),
    h("div", { class: "list" }, list.map((s) => h("button", { class: "item" + (cur && s.id === cur.id ? " on" : ""), onclick: () => { store.set("place", s); resetCars(); go("main"); syncArea(); } },
      h("span", { class: "t" }, s.point.n), h("span", { class: "s" }, `${s.a || HOME}　${usual(byId.get(s.id) || s.point)}${cur && s.id === cur.id ? "　現在用這個" : ""}`)))),
    h("button", { class: "btn", onclick: () => go("share") }, "把現在這個地點傳給家人"),
    h("h2", {}, "找新的地點"),
    h("button", { class: "btn main", onclick: locate }, "找我附近的收運點"),
    h("button", { class: "btn", onclick: openRoads }, "用路名找"),
    h("h2", {}, "國定假日的地點"),
    ...(fixedOf(place().a) ? [h("p", { class: "soft" }, cur && cur.fixed ? cur.fixed : "還沒選"),
      h("button", { class: "btn", onclick: () => go("fixed") }, "更改假日的地點")]
      : [h("p", { class: "soft" }, `環保局沒有公布${place().a}的假日地點。國定假日${telText()}。`), official()]),
  ];
}

function locate() {
  if (!navigator.geolocation) return openRoads("這支手機不能定位，請用路名找。");
  go("locating");
  navigator.geolocation.getCurrentPosition(
    (g) => { if (screen !== "locating") return; here = { x: g.coords.longitude, y: g.coords.latitude, acc: g.coords.accuracy }; loadNear(); },
    (e) => { if (screen !== "locating") return; openRoads(e.code === 1 ? "沒有允許定位，請用路名找。" : "現在定位不到，請用路名找，或到門口、窗邊再試一次。"); },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
}
function locatingScreen() {
  return [h("h1", { class: "busy" }, "正在找您附近的收運點…"), h("progress", {}), h("p", {}, "手機如果問「要不要允許定位」，請按「允許」。"), h("button", { class: "btn", onclick: openRoads }, "不等了，用路名找")];
}
let nearby = []; // 附近幾區的收運點，由近到遠
async function loadNear() { // 只下載範圍在 1.5 公里內的區；住在兩區交界也找得到隔壁區的點
  const mx = 1500 / 101500, my = 1500 / 110800;
  const l = areas.filter((a) => a.box && here.x > a.box[0] - mx && here.x < a.box[2] + mx && here.y > a.box[1] - my && here.y < a.box[3] + my);
  try { await Promise.all(l.map((a) => getArea(a.a))); } catch { if (screen === "locating") openRoads("現在連不上網路，讀不到附近的收運點。請用路名找，或等一下再試。"); return; }
  if (screen !== "locating") return;
  nearby = l.flatMap((a) => packs.get(a.a).points).filter((p) => p.x).map((p) => ({ p, d: GT.dist(here.x, here.y, p.x, p.y) })).sort((a, b) => a.d - b.d);
  if (nearby.length && nearby[0].d < 1500) roadArea = nearby[0].p.a; // 等一下改用路名找時，直接帶出這一區
  go("nearby");
}
let nearMore = false;
function nearbyScreen() {
  const all = nearby, mixed = new Set(all.slice(0, 60).map((o) => o.p.a)).size > 1; // 附近有兩區以上時寫出區名
  const back = backBtn(store.get("place", null) ? "places" : "start");
  if (!all.length || all[0].d > 1500) return [back, h("h1", {}, "附近沒有收運點"), h("p", {}, "1.5 公里內找不到。目前只有臺中市；人在臺中的話，請用路名找。"), h("button", { class: "btn main", onclick: openRoads }, "用路名找")];
  const used = {}, l = nearMore ? all.slice(0, 60) : all.filter((o) => { // 同一條路、同一時段最多先列 3 個，才看得到不同時段
    const k = roadOf(o.p.n) + (GT.toMin(o.p.t.find(Boolean)) < 1050 ? "a" : "b"); return (used[k] = (used[k] || 0) + 1) <= 3;
  }).slice(0, 10);
  return [
    back, h("h1", {}, "請選您平常去的那一個"),
    here.acc > 150 && h("div", { class: "box warn" }, h("b", {}, "位置不太準"), h("p", {}, `可能差到 ${Math.round(here.acc)} 公尺。清單裡沒有的話，請用路名找，或到門口、窗邊再試一次。`)),
    h("div", { class: "list" }, l.map((o) => pointItem(o.p, (mixed ? o.p.a + "　" : "") + meters(o.d)))),
    !nearMore && h("button", { class: "btn", onclick: () => { nearMore = true; render(); } }, "顯示更多"),
    h("button", { class: "btn", onclick: openRoads }, "都不是，用路名找"),
  ];
}

const roadOf = (n) => { const s = n.replace(/[（(].*?[)）]/g, ""); const m = s.match(/^(.*?(?:路|街|大道)(?:[一二三四五六七八九十\d]段)?)/) || s.match(/^(.*?巷)/); return m ? m[1] : s; };
let roadPick = "", roadQ = "";
let roadArea = ""; // 用路名找的區：定位過就用附近那一區，不然用上次找的或目前地點的區；都沒有才請使用者選
async function openRoads(msg) {
  const s = store.get("place", null); msg = typeof msg === "string" ? msg : undefined; // 當按鈕用時傳進來的是事件
  roadPick = ""; roadQ = "";
  if (!roadArea) roadArea = s ? s.a || HOME : "";
  if (!roadArea) return go("areas", msg);
  const a = roadArea; go("roads", msg);
  if (packs.has(a)) return;
  try { await getArea(a); } catch { if (screen === "roads" && roadArea === a) { roadArea = ""; go("areas", `現在讀不到${a}的資料，請確認有連上網路，再選一次。`); } return; }
  if (screen === "roads" && roadArea === a) render();
}
function areasScreen(msg) {
  return [backBtn(store.get("place", null) ? "places" : "start"), msg && h("div", { class: "box warn" }, msg), h("h1", {}, "請選哪一區"),
    h("div", { class: "grid" }, areas.map((x) => h("button", { class: "btn" + (x.a === roadArea ? " main" : ""), onclick: () => { roadArea = x.a; openRoads(); } }, x.a)))];
}
function roadsScreen(msg) {
  const pack = packs.get(roadArea), points = pack ? pack.points : [];
  const back = () => { if (roadPick) { roadPick = ""; render(); } else go(store.get("place", null) ? "places" : "start"); };
  const head = h("button", { class: "back", onclick: back }, "‹ 回上一頁");
  const num = (s) => (s.match(/\d+/g) || []).map(Number);
  const cmp = (a, b) => { const x = num(a.n), y = num(b.n); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) - (y[i] ?? -1); return 0; };
  if (roadPick) return [head, h("h1", {}, roadPick), h("p", { class: "soft" }, "請選您平常去的那一個"), h("div", { class: "list" }, points.filter((p) => roadOf(p.n) === roadPick).sort(cmp).map((p) => pointItem(p)))];
  const top = [head, msg && h("div", { class: "box warn" }, msg), h("h1", {}, roadArea), h("button", { class: "btn", onclick: () => go("areas") }, "換一區")];
  if (!pack) return [...top, h("p", { class: "busy" }, "讀取中，請稍等…")];
  const cnt = {}; for (const p of points) { const r = roadOf(p.n); cnt[r] = (cnt[r] || 0) + 1; }
  const names = Object.keys(cnt).sort((a, b) => a.localeCompare(b, "zh-Hant-TW")), box = h("div", { class: "list" });
  const fill = () => {
    const q = roadQ.trim().replace(/台/g, "臺").replace(/\s/g, "");
    const l = names.filter((n) => n.includes(q) || (q.length > n.length && q.startsWith(n)));
    // 打到門牌（例：福星路12）就直接列出符合的點
    const hit = q.length > 2 && /\d/.test(q) ? points.filter((p) => p.n.includes(q)).sort(cmp).slice(0, 30) : [];
    box.replaceChildren(...hit.map((p) => pointItem(p)), ...l.map((n) => h("button", { class: "item", onclick: () => { roadPick = n; render(); } }, h("span", { class: "t" }, n), h("span", { class: "s" }, `${cnt[n]} 個收運點`))));
    if (!box.children.length) box.append(h("p", {}, `${roadArea}找不到這條路。請換個字，或按上面的「換一區」。`));
  };
  const input = h("input", { type: "search", placeholder: "打路名的一兩個字", "aria-label": "路名", value: roadQ, oninput: (e) => { roadQ = e.target.value; fill(); } });
  fill();
  return [...top, input, box];
}

function choose(p) {
  const a = p.a, list = fixedOf(a), { a: _, ...point } = p;
  const near = p.x && list ? list.filter((f) => f.x).map((f) => ({ f, d: GT.dist(p.x, p.y, f.x, f.y) })).sort((a, b) => a.d - b.d)[0] : null;
  const old = store.get("recent", []).find((s) => s.id === p.id);
  save({ id: p.id, a, point, fixed: (old && old.fixed) || (near ? near.f.n : "") });
  resetCars(); roadPick = ""; roadQ = ""; useArea();
  go(old || !list ? "main" : "fixed", "new");
}
function resetCars() { hist = {}; carsAt = carsOk = 0; }
function save(s) {
  store.set("place", s);
  store.set("recent", [s, ...store.get("recent", []).filter((o) => o.id !== s.id)].slice(0, 6));
}
let fixedAll = false;
function fixedScreen(msg) {
  const s = store.get("place", null), p = place().point;
  let l = (fixedOf(place().a) || []).map((f) => ({ f, d: p.x && f.x ? GT.dist(p.x, p.y, f.x, f.y) : null }));
  if (p.x) l.sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9));
  const noXY = l.filter((o) => o.d === null).length, some = p.x && l.length - noXY >= 4; // 算得出距離的不到 4 個就全部列出來
  if (some && !fixedAll) l = l.slice(0, 4);
  return [
    msg !== "new" && backBtn("places"),
    h("h1", {}, "國定假日要去哪裡倒？"),
    h("p", { class: "soft" }, "元旦、春節這些日子車子不會到門口，只停在固定的地點。請選一個方便的。"),
    h("div", { class: "list" }, l.map((o) => h("button", { class: "item" + (o.f.n === s.fixed ? " on" : ""), onclick: () => { fixedAll = false; save({ ...s, fixed: o.f.n }); go("main"); } },
      h("span", { class: "t" }, o.f.n), h("span", { class: "s" }, `${GT.clockText(GT.toMin(o.f.s))} 到 ${GT.clock(GT.toMin(o.f.e)).t}${o.d !== null ? "　" + meters(o.d) : ""}`)))),
    some && !fixedAll && noXY > 0 && h("p", { class: "soft" }, `另外有 ${noXY} 個地點算不出距離，也可能在您附近。`),
    some && !fixedAll && h("button", { class: "btn", onclick: () => { fixedAll = true; render(); } }, "看全部地點"),
  ];
}

// ---------- 春節 ----------
function springScreen() {
  const pl = place(), sp = hol.spring, today = GT.tp(now()).key, out = [];
  for (let k = sp.from; k <= sp.to; k = GT.addDays(k, 1)) {
    const d = GT.dayPlan(k, pl, hol);
    out.push(h("div", { class: "box day" + (k === today ? " now" : "") }, h("b", {}, `${+k.slice(5, 7)}/${+k.slice(8)} ${GT.wdText(k).slice(2)}`), h("span", { class: "what" }, planText(d)), h("span", {}, d.name), h("span", {}, d.where || d.note || "")));
  }
  return [backBtn("main"), h("h1", {}, "春節倒垃圾時間"), h("div", { class: "list" }, out),
    h("p", { class: "soft" }, `「還沒公布」的日子，環保局公告後會補上。${telText()}。`),
    h("p", { class: "soft small" }, `資料查核日期：${GT.dateText(hol.checked)}　`, h("a", { href: hol.src, target: "_blank", rel: "noopener" }, "看官方公告"))];
}

// ---------- 設定、試看、加到主畫面 ----------
const at = (key, t) => GT.keyMs(key) + GT.toMin(t) * 60000;
function demoNow() { // 下一個照班表收的日子，當作「快到了」的示範
  const pl = place(); let k = GT.tp(Date.now()).key;
  for (let i = 0; i < 20 && GT.dayPlan(k, pl, hol).kind !== "go"; i++) k = GT.addDays(k, 1);
  return GT.keyMs(k) + GT.dayPlan(k, pl, hol).min * 60000;
}
function settingsScreen() {
  const big = store.get("big", false), see = (n, v) => h("button", { class: "btn", onclick: () => { preview = v(); go("main"); } }, n);
  const f = place().fixed, ft = f ? GT.toMin(f.s) - 90 : 480, ms = (k) => GT.keyMs(k) + ft * 60000;
  return [
    backBtn("main"), h("h1", {}, "設定"),
    h("button", { class: "btn", onclick: () => { store.set("big", !big); applyBig(); render(); } }, big ? "字改回一般大小" : "字再放大"),
    !standalone() && h("button", { class: "btn", onclick: () => go("install") }, "加到手機主畫面"),
    h("button", { class: "btn", onclick: () => go("qr") }, "給別人掃碼（QR Code）"),
    h("button", { class: "btn", onclick: () => go("share") }, "把地點傳給家人"),
    h("button", { class: "btn", onclick: () => go("spring") }, "看整個春節"),
    h("h2", {}, "提前幾分鐘提醒"),
    h("p", { class: "soft" }, "走到收運點比較久的，請選 15 分鐘。綠色是還有時間，橘色是請現在下樓。"),
    h("div", { class: "row" }, LEADS.map((n) => h("button", { class: "btn" + (n === lead() ? " main" : ""), "aria-pressed": String(n === lead()), onclick: () => { store.set("lead", n); green = ""; render(); } }, `${n} 分鐘`))),
    h("p", { class: "soft small" }, "分鐘數是推算的，實際可能差幾分鐘。"),
    h("h2", {}, "試看其他情況"),
    h("p", { class: "soft" }, "只是看看畫面長怎樣，不會改到設定。"),
    see("還有 10 分鐘", () => ({ now: demoNow(), demo: "near", more: 10 })),
    see("還有 5 分鐘", () => ({ now: demoNow(), demo: "near", more: 5 })),
    see("車子應該到了", () => ({ now: demoNow(), demo: "due", more: -2 })),
    see("車子過了", () => ({ now: demoNow(), demo: "passed" })),
    see("國定假日前一天", () => ({ now: at("2027-04-04", "10:00") })),
    see("2月1日，開始提醒春節", () => ({ now: at("2027-02-01", "10:00") })),
    see("大年初一早上", () => ({ now: ms("2027-02-06") })),
    h("label", {}, "或自己選日期", h("input", { type: "date", min: "2027-01-01", max: "2027-12-31", onchange: (e) => { if (/^\d{4}-\d\d-\d\d$/.test(e.target.value)) { preview = { now: at(e.target.value, "10:00") }; go("main"); } } })),
    h("h2", {}, "關於"),
    h("p", { class: "soft small" }, `版本 ${APP_VERSION}，${place().a}班表日期 ${built || "讀取中"}，假日資料查核 ${hol.checked}。`),
    h("p", { class: "soft small" }, "資料來源：臺中市政府開放資料、臺中市政府環境保護局公告；收運點位置參考 © OpenStreetMap 貢獻者。本網頁不是官方服務，實際收運以環保局公告為準。車子位置每 5 分鐘才更新一次。"),
    h("p", { class: "foot" }, "© 2026 F.Y.M Garbage Truck Reminder.", h("br"), "All rights reserved.", h("br"), "Concept, system architecture, workflow design, feature planning, and product design by F.Y.M.", h("br"), "Software implementation developed with AI-assisted programming using Claude."),
  ];
}
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
let installEvent = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; if (["install", "welcome"].includes(screen)) render(); });
addEventListener("appinstalled", () => { installEvent = null; installed = true; if (["install", "welcome"].includes(screen)) render(); });
let installed = false;
const UA = navigator.userAgent;
const isIos = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1), isAndroid = /Android/.test(UA), inLine = /\bLine\//i.test(UA);
// iPhone 不放 manifest：這樣「加入主畫面」記住的是現在的網址，選好的地點（網址 # 後面）才帶得過去
if (!isIos) document.head.append(h("link", { rel: "manifest", href: "manifest.json" }));

// 步驟圖：自己畫的簡圖，標出要按哪裡
function pic(label, body) {
  const d = document.createElement("div"); d.className = "pic"; d.setAttribute("role", "img"); d.setAttribute("aria-label", label);
  d.innerHTML = `<svg viewBox="0 0 300 84" aria-hidden="true">${body}</svg>`; return d; // body 都是下面寫死的圖，沒有外來文字
}
const RING = (x, y, w, t) => `<rect x="${x}" y="${y}" width="${w}" height="${t}" rx="12" fill="none" stroke="#e0531f" stroke-width="5"/>`;
const PHONE = '<rect x="2" y="2" width="296" height="80" rx="12" fill="#fff" stroke="#cfd3c8" stroke-width="2"/>';
const T = (x, y, t, more = "") => `<text x="${x}" y="${y}" font-size="20" font-weight="700" fill="#18251e" ${more}>${t}</text>`;
const PICS = {
  share: () => pic("分享按鈕：方框加向上箭頭", PHONE + '<g fill="none" stroke="#1769d1" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M141 36h-7v28h32V36h-7M150 52V18M141 26l9-9 9 9"/></g><g fill="none" stroke="#b9c0b6" stroke-width="4" stroke-linecap="round"><path d="M44 30 34 42l10 12M256 30l10 12-10 12"/></g>' + RING(118, 8, 64, 68)),
  add: () => pic("選單裡的「加入主畫面」", PHONE + T(28, 49, "加入主畫面") + '<g fill="none" stroke="#18251e" stroke-width="3.5" stroke-linecap="round"><rect x="244" y="28" width="28" height="28" rx="7"/><path d="M258 35v14M251 42h14"/></g>' + RING(12, 14, 276, 56)),
  ok: () => pic("右上角的「加入」", PHONE + T(20, 49, "取消", 'style="fill:#8a938c"') + T(150, 49, "垃圾車", 'text-anchor="middle"') + T(236, 49, "加入", 'style="fill:#1769d1"') + RING(224, 18, 64, 48)),
  dots: () => pic("右上角的三個點", PHONE + '<rect x="18" y="26" width="220" height="32" rx="16" fill="#eceee8"/><g fill="#18251e"><circle cx="266" cy="30" r="4"/><circle cx="266" cy="42" r="4"/><circle cx="266" cy="54" r="4"/></g>' + RING(246, 12, 40, 60)),
  add2: () => pic("選單裡的「加到主畫面」", PHONE + T(28, 49, "加到主畫面") + RING(12, 14, 276, 56)),
};
const step = (n, text, p) => h("li", { class: "step" }, h("b", {}, `${n}　${text}`), PICS[p]());
const iosSteps = () => [h("ol", { class: "steps" }, step(1, "按這個「分享」", "share"), step(2, "往下滑，按「加入主畫面」", "add"), step(3, "按右上角的「加入」", "ok")),
  h("p", { class: "soft" }, "找不到「分享」的話，先按畫面上的「⋯」。請用 Safari 打開這個網頁。")];
const androidSteps = () => (installEvent
  ? [h("button", { class: "btn main huge", onclick: () => { const e = installEvent; installEvent = null; e.prompt(); render(); } }, "立即安裝"), h("p", { class: "soft" }, "手機會再問一次，請按「安裝」。")]
  : [h("ol", { class: "steps" }, step(1, "按右上角的三個點", "dots"), step(2, "按「加到主畫面」或「安裝」", "add2")), h("p", { class: "soft" }, "請用 Chrome 打開這個網頁。")]);
function installBody() {
  if (installed) return [h("div", { class: "box" }, h("b", {}, "放好了"), h("p", {}, "以後從主畫面的「垃圾車」圖示打開。"))];
  if (inLine) return [h("p", {}, "現在是在 LINE 裡面，要先換到手機的瀏覽器才能放。"), h("a", { class: "btn main", href: shareUrl() }, "用瀏覽器打開")];
  return isIos ? iosSteps() : androidSteps();
}
function installScreen() { // 手機只列自己的做法；電腦兩種都列
  const pc = !isIos && !isAndroid;
  return [backBtn(store.get("place", null) ? "settings" : "start"), h("h1", {}, "放到手機主畫面"), pc && h("h2", {}, "Android 手機"), ...installBody(), ...(pc ? [h("h2", {}, "iPhone"), ...iosSteps()] : [])];
}
// 手機第一次打開：先請他放到主畫面
const wantWelcome = () => (isIos || isAndroid) && !standalone() && !store.get("skipInstall", false);
function welcomeScreen() {
  const s = store.get("place", null);
  return [
    s && h("div", { class: "box" }, h("p", {}, "已經幫您選好地點"), h("b", {}, s.point.n), h("p", {}, usual(s.point))),
    h("h1", {}, "先放到手機主畫面"), h("p", { class: "soft" }, "放好以後，按一下「垃圾車」圖示就能打開。"),
    ...installBody(),
    h("button", { class: "btn", onclick: () => { store.set("skipInstall", true); go(store.get("place", null) ? "main" : "start"); } }, installed ? "繼續" : "先不要，直接用"),
  ];
}

// ---------- 把選好的地點傳給家人 ----------
// 網址 # 後面是「區.地點.假日地點」的短代號，不會送到伺服器，裡面也沒有住址
function code(t) { let x = 0x811c9dc5; for (const c of new TextEncoder().encode(t)) x = Math.imul(x ^ c, 0x01000193); return (x >>> 0).toString(36); }
function placeHash() {
  const s = store.get("place", null); if (!s) return "";
  return `#g=${areaOf(s.a || HOME).f}.${code(s.id)}${s.fixed ? "." + code(s.fixed) : ""}`;
}
// openExternalBrowser=1：在 LINE 裡點開時，直接用手機的瀏覽器打開，才能放到主畫面
const shareUrl = () => `${location.origin}${location.pathname}?openExternalBrowser=1${placeHash()}`;
async function shareScreenSend() {
  const s = store.get("place", null), url = shareUrl(), text = `垃圾車提醒，已經選好地點：${s.point.n}`;
  if (navigator.share) { try { await navigator.share({ title: "垃圾車提醒", text, url }); return; } catch (e) { if (e.name === "AbortError") return; } }
  try { await navigator.clipboard.writeText(`${text}\n${url}`); go("share", "copied"); } catch { go("share", "manual"); }
}
function shareScreen(msg) {
  const s = store.get("place", null);
  return [backBtn("places"), h("h1", {}, "傳給家人"), h("p", { class: "soft" }, "家人點開連結，就已經選好這個地點，不用自己找。"),
    h("div", { class: "box" }, h("b", {}, s.point.n), h("p", {}, `${s.a || HOME}　${usual(s.point)}`), s.fixed && h("p", { class: "soft" }, `國定假日：${s.fixed}`)),
    h("p", { class: "soft" }, "不是這個地點的話，請先回上一頁換成家人的地點。"),
    h("button", { class: "btn main", onclick: shareScreenSend }, "傳出連結（LINE 等）"),
    msg === "copied" && h("div", { class: "box" }, h("b", {}, "連結已經複製"), h("p", {}, "請到 LINE 貼上，傳給家人。")),
    msg === "manual" && h("div", { class: "box warn" }, h("p", {}, "請長按下面的網址複製："), h("p", { class: "url" }, shareUrl()))];
}
// 給身邊的人掃：只有網址，不帶自己的地點（icons/qr.png 和海報同一個）
function qrScreen() {
  return [backBtn("settings"), h("h1", {}, "給別人掃碼"), h("p", { class: "soft" }, "請對方打開手機的「相機」，對準下面的方格圖，再按跳出的網址。"),
    h("img", { class: "qr", src: "icons/qr.png", alt: "垃圾車提醒的 QR Code" }), h("p", { class: "url" }, "https://h73467-cpu.github.io/garbage-truck/"),
    h("p", { class: "soft small" }, "對方要自己選收運點，看不到您的地點。")];
}
let offered = null; // 連結帶來、和目前不同的地點
async function readLink() { // 打開家人傳的連結，或從 iPhone 主畫面圖示第一次打開
  const m = location.hash.match(/^#g=([a-z]+)\.([0-9a-z]+)(?:\.([0-9a-z]+))?$/); if (!m) return;
  const cur = store.get("place", null);
  if (standalone() && cur) return; // 主畫面圖示每次都帶同一個網址，已經選過就照手機裡的
  if (cur && placeHash() === location.hash) return;
  const ar = areas.find((x) => x.f === m[1]); let p = null;
  try { p = ar && (await getArea(ar.a)).points.find((q) => code(q.id) === m[2]); } catch { linkMsg = "現在讀不到連結裡的地點，請確認有連上網路，再點一次連結。"; return; }
  if (!p) { linkMsg = "連結裡的地點已經沒有了，可能是班表改了。請重新選一次。"; return; }
  const { a, ...point } = p, f = m[3] && (fixedOf(a) || []).find((q) => code(q.n) === m[3]);
  const s = { id: p.id, a, point, fixed: f ? f.n : "" };
  if (cur && cur.id === s.id && cur.fixed === s.fixed) return;
  if (cur) { offered = s; screen = "offer"; return; }
  save(s); useArea(); screen = wantWelcome() ? "welcome" : "main";
}
let linkMsg = "";
function offerScreen() {
  const s = offered, cur = store.get("place", null);
  const done = (use) => { if (use) { save(s); resetCars(); useArea(); } offered = null; go(use && wantWelcome() ? "welcome" : "main"); };
  return [h("h1", {}, "要換成這個地點嗎？"), h("div", { class: "box" }, h("p", {}, "連結裡的地點"), h("b", {}, s.point.n), h("p", {}, `${s.a}　${usual(s.point)}`)),
    h("button", { class: "btn main", onclick: () => done(true) }, "換成這個"), h("button", { class: "btn", onclick: () => done(false) }, `不換，留著${cur.point.n}`)];
}
addEventListener("hashchange", () => { if (hol) readLink().then(() => { render(); poll(); }); });
// 網址跟著目前的地點走：iPhone 加到主畫面時才帶得到；其他手機用完就清掉
function syncHash() {
  if (standalone() || offered) return;
  const want = isIos ? placeHash() : "";
  if (location.hash !== want && (want || location.hash.startsWith("#g="))) history.replaceState(null, "", location.pathname + location.search + want);
}

// ---------- 切換與重畫 ----------
const SCREENS = { main: mainScreen, start: startScreen, places: placesScreen, locating: locatingScreen, nearby: nearbyScreen, areas: areasScreen, roads: roadsScreen, welcome: welcomeScreen, share: shareScreen, qr: qrScreen, offer: offerScreen, fixed: fixedScreen, spring: springScreen, settings: settingsScreen, install: installScreen };
let arg;
function go(s, a) { if (s === "nearby") nearMore = false; screen = s; arg = a; render(); scrollTo(0, 0); poll(); }
function render() {
  if (!hol) return;
  if (!store.get("place", null) && ["main", "places", "fixed", "spring", "settings", "share", "qr"].includes(screen)) screen = wantWelcome() && !linkMsg ? "welcome" : "start";
  if (screen === "offer" && !offered) screen = "main";
  syncHash();
  $view.replaceChildren(...SCREENS[screen](arg).filter(Boolean));
  drawBars();
}
let waiting = null;
function drawBars() {
  const b = [];
  if (preview) { const t = GT.tp(preview.now); b.push(h("div", { class: "bar" }, h("span", {}, `試看：${GT.dateText(t.key)} ${GT.clockText(Math.floor(t.min))}`), h("button", { onclick: () => { preview = null; go("main"); } }, "結束試看"))); }
  if (waiting) b.push(h("div", { class: "bar" }, h("span", {}, "有新版本"), h("button", { onclick: () => waiting.postMessage({ type: "skip-waiting" }) }, "立即更新")));
  $bars.replaceChildren(...b);
}
function applyBig() { document.documentElement.classList.toggle("big", store.get("big", false)); }

// ---------- 車子位置：只在快收運的時段、畫面開著時才讀 ----------
function wantCars() {
  if (preview || document.hidden || screen !== "main" || !hol || !store.get("place", null)) return false;
  const pl = place(), n = GT.tp(Date.now()), plan = GT.dayPlan(n.key, pl, hol);
  if (plan.min === undefined || plan.kind === "shift") return false;
  if (plan.kind === "fixed") return n.min > plan.min - 20 && n.min < plan.end + 5;
  return n.min > plan.min - 75 && n.min < plan.min + 45;
}
function carsText() {
  const t = carsOk && GT.clockText(Math.floor(GT.tp(carsOk).min));
  if (carsFail) return `現在連不上車子位置的資料，會繼續自動再試。${t ? `上次更新：${t}` : ""}`;
  return t && Date.now() - carsOk < 90000 ? `${t} 已更新` : "正在更新車子位置…";
}
async function poll() {
  if (polling || !wantCars() || Date.now() - carsAt < (green ? 25000 : 40000)) return;
  const me = polling = new AbortController();
  let rows = null;
  try { rows = await getJson(CARS_URL, 20000, me); } catch { /* 下面處理 */ }
  if (polling !== me) return; // 重新打開時已經改抓新的，這次的不算
  polling = null; carsAt = Date.now();
  if (rows) {
    GT.merge(hist, rows, Date.now()); carsFail = false; carsOk = Date.now();
    const pl = place(), p = pl.point, b = areaOf(pl.a).box, keep = {}; // 只留附近的車，重新打開時還知道車子剛才在哪
    const isNear = (o) => (p.x ? GT.dist(o.x, o.y, p.x, p.y) < 3000 : !!b && o.x > b[0] && o.x < b[2] && o.y > b[1] && o.y < b[3]); // 別區有同名的路，太遠的不留
    for (const [c, a] of Object.entries(hist)) if (c === p.c || isNear(a[a.length - 1])) keep[c] = a;
    hist = keep; store.set("hist", hist);
  } else if (eager) { carsAt = 0; setTimeout(poll, 3000); } // 手機剛醒來網路常慢一點，先不說連不上
  else carsFail = true;
  eager = false;
  if (screen === "main") render();
}
setInterval(() => { if (screen === "main" && !document.hidden) render(); poll(); }, 15000);

// ---------- 離開再回來（滑別的 App、關螢幕）：馬上更新 ----------
let leftAt = 0;
function comeBack() {
  if (!hol) return;
  const away = leftAt ? Date.now() - leftAt : 0; leftAt = 0;
  // 離開超過 5 分鐘就回到今天的主畫面；剛選好地點、還沒選假日地點的除外
  if (away > 300000 && store.get("place", null) && !["offer", "welcome"].includes(screen) && !(screen === "fixed" && arg === "new")) {
    const moved = preview || screen !== "main";
    preview = null; screen = "main"; roadPick = ""; roadQ = "";
    if (moved) scrollTo(0, 0);
  }
  if (polling) { polling.abort(); polling = null; carsAt = 0; } // 上次抓到一半就離開，重新抓
  if (carsFail) { carsFail = false; carsAt = 0; }
  eager = true;
  if (Date.now() - dataAt > 3600000) loadData().then(() => { if (screen === "main") render(); poll(); }).catch(() => {});
  render(); poll();
}
document.addEventListener("visibilitychange", () => { if (document.hidden) leftAt = Date.now(); else comeBack(); });
addEventListener("pageshow", (e) => { if (e.persisted) comeBack(); });

// ---------- 啟動 ----------
let dataAt = 0;
async function loadData() {
  const [d, hd] = await Promise.all([getJson("data/areas.json", 20000), getJson("data/holidays.json", 20000)]);
  areas = d.areas; known = new Set(d.cars); hol = hd; dataAt = Date.now();
  const s = store.get("place", null);
  if (s) await getArea(s.a || HOME, true).catch(() => {}); // 讀不到就繼續用上次的
  useArea();
}
async function start() {
  applyBig();
  try { await loadData(); } catch {
    $view.replaceChildren(h("h1", {}, "現在讀不到資料"), h("p", {}, "請確認手機有連上網路，再按一次。"), h("button", { class: "btn main", onclick: () => location.reload() }, "再試一次"));
    return;
  }
  hist = GT.merge(store.get("hist", {}), [], Date.now());
  await readLink();
  render(); poll();
}
if ("serviceWorker" in navigator) {
  const first = !navigator.serviceWorker.controller;
  navigator.serviceWorker.register("sw.js").then((reg) => {
    const check = () => { if (reg.waiting && !first) { waiting = reg.waiting; drawBars(); } };
    check();
    reg.addEventListener("updatefound", () => { const w = reg.installing; w && w.addEventListener("statechange", check); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (waiting) location.reload(); });
}
start();
