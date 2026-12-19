// Çevrimdışı çalışma için service worker.
// - Uygulama (sayfa, assets, simgeler): doğrudan önbellekten. Ağ beklenmez; yeni sürüm, sw.js değişince
//   arka planda kurulur ve bir sonraki açılışta devreye girer.
// - Veri (report.json, puzzles.json): önce ağ, ama en fazla DATA_WAIT_MS; cevap gelmezse önbellek.
// Neden: modeme bağlı ama internet yokken istekler hata vermez, askıda kalır. Yalnızca hatayı
// beklemek uygulamanın hiç açılmamasına yol açıyordu.
const VERSION = "20261219163902";
// Önbellek adı siteye göre ayrılır: aynı alan adındaki diğer sitenin (ör. /chess-panel-serkan/)
// önbelleği silinmesin.
const PREFIX = "satranc:" + new URL(self.registration.scope).pathname + ":";
const CACHE = PREFIX + VERSION;
const CORE = ["manifest.webmanifest", "report.json", "puzzles.json",
  "icons/icon-192.png", "icons/icon-512.png", "icons/favicon.png"];

const DATA_WAIT_MS = 2500;

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    // Sayfa ve yüklediği derlenmiş dosyalar aynı sürümden olmalı: HTML'i bir kez, HTTP önbelleğini
    // atlayarak al ve dosya listesini ondan çıkar.
    const page = await fetch("index.html", { cache: "no-store" });
    if (!page.ok) throw new Error("index.html alınamadı");
    const html = await page.clone().text();
    const assets = [...html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+)"/g)].map((m) => m[1]);
    await c.addAll([...CORE, ...assets].map((u) => new Request(u, { cache: "reload" })));
    await c.put("index.html", page);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      // bu sitenin eski sürümleri + ilk sürümün önekli olmayan önbelleği ("satranc-<sürüm>")
      if (k !== CACHE && (k.startsWith(PREFIX) || /^satranc-\d+$/.test(k))) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

/** Ağdan al ve önbelleği güncelle. Yalnızca başarılı cevap döner, yoksa hata fırlatır. */
async function fromNetwork(req, key) {
  const res = await fetch(req, { cache: "no-store" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  await (await caches.open(CACHE)).put(key, res.clone());
  return res;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;

  if (req.mode === "navigate") {
    e.respondWith((async () => (await (await caches.open(CACHE)).match("index.html")) || fetch(req))());
    return;
  }

  if (url.pathname.endsWith(".json")) {
    const key = url.pathname.split("/").pop();
    const net = fromNetwork(req, key);
    // süre dolsa da istek sürer: geç gelen veri bir sonraki açılış için önbelleğe yazılır
    e.waitUntil(net.catch(() => {}));
    e.respondWith((async () => {
      const cached = await (await caches.open(CACHE)).match(key);
      if (!cached) return net;
      const timeout = new Promise((resolve) => setTimeout(resolve, DATA_WAIT_MS, cached));
      return Promise.race([net.catch(() => cached), timeout]);
    })());
    return;
  }

  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok) c.put(req, res.clone());
    return res;
  })());
});
