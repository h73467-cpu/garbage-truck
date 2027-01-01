// 每次發新版都要改 VERSION（app.js 的 APP_VERSION 一起改），手機才會跳出「有新版本」
const VERSION = "2027-01-01.4";
const CACHE = "gt-shell-" + VERSION, DATA = "gt-data";
const SHELL = ["./", "index.html", "app.css", "core.js", "app.js", "manifest.json", "icons/icon-180.png", "icons/icon-192.png", "icons/favicon-32.png", "icons/qr.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("gt-shell-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("message", (e) => { if (e.data && e.data.type === "skip-waiting") self.skipWaiting(); });

// 班表、假日資料：先上網拿最新的，6 秒拿不到才用上次存的（春節安排改了，不用更新版本就看得到）
async function fresh(req) {
  const c = await caches.open(DATA), ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(req.url, { cache: "no-cache", signal: ctrl.signal });
    if (!r.ok) throw new Error(r.status);
    const body = await r.blob(), headers = { "content-type": "application/json" };
    await c.put(req.url, new Response(body, { headers }));
    return new Response(body, { headers });
  } catch (err) {
    const hit = await c.match(req.url);
    if (hit) return hit;
    return fetch(req);
  } finally { clearTimeout(t); }
}
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  if (u.pathname.includes("/data/")) return e.respondWith(fresh(e.request));
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
