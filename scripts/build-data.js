// 下載臺中市清運班表，整理成手機用的西屯區小檔 data/xitun.json
// 用法：node scripts/build-data.js [已下載的全市班表.json]
// 注意：這個網站擋國外主機，要在台灣的電腦執行
const fs = require("fs"), path = require("path"), DATA = path.join(__dirname, "../data/");
const URL_ = "https://newdatacenter.taichung.gov.tw/api/v1/no-auth/resource.download?rid=68d1a87f-7baa-4b50-8408-c36a3a7eda68";
(async () => {
  const raw = process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : await (await fetch(URL_, { signal: AbortSignal.timeout(90000) })).text();
  const rows = JSON.parse(raw.replace(/^\ufeff/, "")).filter((x) => x.area === "西屯區");
  if (rows.length < 1000) throw new Error("西屯區只有 " + rows.length + " 筆，資料不正常，不更新");
  const xy = JSON.parse(fs.readFileSync(DATA + "coords.json", "utf8"));
  const days = [1, 2, 3, 4, 5, 6, 7], seen = {}, points = [];
  for (const r of rows) {
    const t = days.map((d) => r[`g_d${d}_time_s`] || "");
    if (!t.some(Boolean)) continue;
    // 代號不含車號：市府換車時，長輩選好的地點還找得到
    const base = r.village + "|" + r.caption; seen[base] = (seen[base] || 0) + 1;
    const p = { id: seen[base] > 1 ? base + "|" + seen[base] : base, n: r.caption, v: r.village, c: r.car_licence, t, r: days.map((d) => (r[`r_d${d}_time_s`] ? "1" : "0")).join("") };
    if (xy[r.caption]) [p.x, p.y] = xy[r.caption];
    points.push(p);
  }
  const file = DATA + "xitun.json", old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  if (JSON.stringify(old.points) === JSON.stringify(points)) return console.log("班表沒有變動");
  // 自動上傳前的檢查：和上一版差太多就不更新，留給人看（確定沒問題時加 FORCE=1 執行）
  if (old.points && !process.env.FORCE) {
    const ids = new Set(points.map((p) => p.id)), gone = old.points.filter((p) => !ids.has(p.id)).length;
    const runs = (a) => a.reduce((s, p) => s + p.t.filter(Boolean).length, 0), was = runs(old.points), now = runs(points);
    if (gone > old.points.length * 0.1) throw new Error("少了 " + gone + " 個收運點，變動太大，不更新");
    if (now < was * 0.9) throw new Error("每週收運次數從 " + was + " 變成 " + now + "，變動太大，不更新");
    if (points.some((p) => p.t.some((t) => t && !/^\d{1,2}:?\d{2}$/.test(t)))) throw new Error("時間格式和以前不同，不更新");
  }
  const built = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  fs.writeFileSync(file, JSON.stringify({ built, points }));
  console.log("已更新", points.length, "個收運點，有座標", points.filter((p) => p.x).length, "，", Math.round(fs.statSync(file).size / 1024), "KB");
})().catch((e) => { console.error("失敗：" + e.message); process.exit(1); });
