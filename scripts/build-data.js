// 下載臺中市清運班表，整理成手機用的小檔：每區一個 data/<代號>.json，加上目錄 data/areas.json
// 用法：node scripts/build-data.js [已下載的全市班表.json]
// 注意：這個網站擋國外主機，要在台灣的電腦執行
const fs = require("fs"), path = require("path"), DATA = path.join(__dirname, "../data/");
const URL_ = "https://newdatacenter.taichung.gov.tw/api/v1/no-auth/resource.download?rid=68d1a87f-7baa-4b50-8408-c36a3a7eda68";
// 西屯區沿用第一版的檔名（xitun）和收運點代號，已經選好地點的手機才不用重選。電話出自環保局 116 年各區定點表
const AREAS = [
  ["中區", "zhong", "04-22659048"], ["東區", "dong", "04-22631385"], ["南區", "nan", "04-22631385"], ["西區", "xi", "04-22659048"], ["北區", "bei", "04-24261446"],
  ["西屯區", "xitun", "04-24254708"], ["南屯區", "nantun", "04-24711722"], ["北屯區", "beitun", "04-24264420"],
  ["豐原區", "fengyuan", "04-25236863"], ["大里區", "dali", "04-24922934"], ["太平區", "taiping", "04-22765590"], ["潭子區", "tanzi", "04-25363643"], ["大雅區", "daya", "04-25687864"], ["神岡區", "shengang", "04-25620846"],
  ["后里區", "houli", "04-25571966"], ["烏日區", "wuri", "04-23357320"], ["霧峰區", "wufeng", "04-23335092"], ["沙鹿區", "shalu", "04-26350468"], ["清水區", "qingshui", "04-26277048"], ["梧棲區", "wuqi", "04-26595056"],
  ["龍井區", "longjing", "04-26363019"], ["大肚區", "dadu", "04-26998757"], ["大甲區", "dajia", "04-26860516"], ["外埔區", "waipu", "04-26830597"], ["大安區", "daan", "04-26712849"],
  ["東勢區", "dongshi", "04-25885792"], ["石岡區", "shigang", "04-25724213"], ["新社區", "xinshe", "04-25821149"], ["和平區", "heping", ""],
];
const DAYS = [1, 2, 3, 4, 5, 6, 7];
const readOld = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {});

function pointsOf(area, rows, xy) {
  const seen = {}, points = [];
  for (const r of rows) {
    const t = DAYS.map((d) => r[`g_d${d}_time_s`] || "");
    if (!t.some(Boolean) || r.task_type === "往廠" || /^進?焚化廠號/.test(r.caption)) continue; // 車子進焚化廠，不是收運點
    // 代號不含車號：市府換車時，長輩選好的地點還找得到
    const base = (area === "西屯區" ? "" : area + "|") + r.village + "|" + r.caption; seen[base] = (seen[base] || 0) + 1;
    const p = { id: seen[base] > 1 ? base + "|" + seen[base] : base, n: r.caption, v: r.village, c: r.car_licence, t, r: DAYS.map((d) => (r[`r_d${d}_time_s`] ? "1" : "0")).join("") };
    if (xy[r.caption]) [p.x, p.y] = xy[r.caption];
    points.push(p);
  }
  return points;
}
// 自動上傳前的檢查：和上一版差太多就不更新，留給人看（確定沒問題時加 FORCE=1 執行）
function problem(old, points) {
  if (!points.length) return "沒有資料";
  if (points.some((p) => p.t.some((t) => t && !/^\d\d:\d\d$/.test(t)))) return "時間格式和以前不同";
  if (!old || process.env.FORCE) return "";
  const ids = new Set(points.map((p) => p.id)), gone = old.filter((p) => !ids.has(p.id)).length;
  const runs = (a) => a.reduce((s, p) => s + p.t.filter(Boolean).length, 0), was = runs(old), now = runs(points);
  if (gone > Math.max(3, old.length * 0.1)) return `少了 ${gone} 個收運點，變動太大`;
  if (now < was * 0.9) return `每週收運次數從 ${was} 變成 ${now}，變動太大`;
  return "";
}
(async () => {
  const raw = process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : await (await fetch(URL_, { signal: AbortSignal.timeout(90000) })).text();
  const all = JSON.parse(raw.replace(/^\ufeff/, "")), coords = JSON.parse(fs.readFileSync(DATA + "coords.json", "utf8"));
  if (all.length < 15000) throw new Error("全市只有 " + all.length + " 筆，資料不正常，不更新");
  const built = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10), bad = [], changed = [], areas = [], cars = new Set();
  for (const [a, f, tel] of AREAS) {
    const file = DATA + f + ".json", old = readOld(file);
    let points = pointsOf(a, all.filter((x) => x.area === a), coords[a] || {});
    const why = problem(old.points, points);
    if (why) { // 只有這一區不更新，繼續用上次的
      bad.push(a + why); points = old.points || [];
    } else if (JSON.stringify(old.points) !== JSON.stringify(points)) { fs.writeFileSync(file, JSON.stringify({ built, points })); changed.push(a); }
    const g = points.filter((p) => p.x), X = g.map((p) => p.x), Y = g.map((p) => p.y);
    points.forEach((p) => cars.add(p.c));
    areas.push({ a, f, tel, n: points.length, box: g.length > 5 ? [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)] : null });
  }
  const index = JSON.stringify({ areas, cars: [...cars].filter(Boolean).sort() });
  if (!fs.existsSync(DATA + "areas.json") || fs.readFileSync(DATA + "areas.json", "utf8") !== index) fs.writeFileSync(DATA + "areas.json", index);
  console.log(changed.length ? "已更新 " + changed.length + " 區：" + changed.join("、") : "班表沒有變動");
  if (bad.length) console.log("這幾區不更新：" + bad.join("；"));
})().catch((e) => { console.error("失敗：" + e.message); process.exit(1); });
