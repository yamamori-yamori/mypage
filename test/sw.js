/* novedit Service Worker — network-first shell cache (no version UI)
 *
 * オンライン: 常にネットの HTML を優先し、成功時にキャッシュ更新
 * オフライン: 前回成功分のキャッシュがあればそれを返す
 * 対象は同一ディレクトリのシェルだけ（novedit.html / manifest / icons / この sw.js）
 * file:// では登録されない（ページ側）
 */
/* キャッシュ名を変えると activate で旧キャッシュを捨てる（SW ファイル更新時に上げる） */
var CACHE = "novedit-shell-v3";

var SHELL = [
  "./novedit.html",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png"
];

function toAbs(path) {
  return new URL(path, self.registration.scope).href;
}

function isShellUrl(url) {
  try {
    var u = typeof url === "string" ? new URL(url) : url;
    if (u.origin !== self.location.origin) return false;
    var shell = SHELL.map(toAbs);
    if (shell.indexOf(u.href) >= 0) return true;
    // クエリ等が付いた novedit.html もシェル対象にする（/ や index.html のナビゲーションは isAppNavigate が担当）
    var html = toAbs("./novedit.html");
    if (u.pathname === new URL(html).pathname) return true;
    return false;
  } catch (e) {
    return false;
  }
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return Promise.all(
        SHELL.map(function (p) {
          var req = new Request(toAbs(p), { cache: "reload" });
          return fetch(req)
            .then(function (res) {
              if (res && res.ok) return cache.put(req, res.clone());
            })
            .catch(function () { /* 初回オフライン等は無視 */ });
        })
      );
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (k) {
          if (k !== CACHE && k.indexOf("novedit-shell-") === 0) {
            return caches.delete(k);
          }
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function isAppNavigate(url) {
  try {
    var u = typeof url === "string" ? new URL(url) : url;
    if (u.origin !== self.location.origin) return false;
    var htmlPath = new URL(toAbs("./novedit.html")).pathname;
    var scopePath = new URL(self.registration.scope).pathname;
    return u.pathname === htmlPath || u.pathname === scopePath || u.pathname === scopePath + "index.html";
  } catch (e) {
    return false;
  }
}

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;

  var url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  // ナビゲーションは本体（novedit.html / スコープ直下）のみ network-first。
  // 同フォルダの仕様書・自己診断版で本体キャッシュを上書きしない（C-09）。
  var nav = req.mode === "navigate" && isAppNavigate(url);
  if (!nav && !isShellUrl(url)) return;

  event.respondWith(networkFirst(req, nav, event));
});

function networkFirst(req, isNavigate, event) {
  return fetch(req)
    .then(function (res) {
      if (res && res.ok && (isNavigate || isShellUrl(req.url))) {
        var copy = res.clone();
        var p = caches.open(CACHE).then(function (cache) {
          // navigate は novedit.html としても保存（オフライン起動用）
          if (isNavigate) {
            return cache.put(toAbs("./novedit.html"), copy.clone()).catch(function () {});
          }
          return cache.put(req, copy).catch(function () {});
        });
        if (event && typeof event.waitUntil === "function") event.waitUntil(p);
      }
      return res;
    })
    .catch(function () {
      return caches.open(CACHE).then(function (cache) {
        return cache.match(req).then(function (hit) {
          if (hit) return hit;
          if (isNavigate) return cache.match(toAbs("./novedit.html"));
          return undefined;
        }).then(function (hit2) {
          if (hit2) return hit2;
          return new Response("novedit: offline and no cache", {
            status: 503,
            statusText: "Service Unavailable",
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          });
        });
      });
    });
}
