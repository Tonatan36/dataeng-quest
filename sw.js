"use strict";
/* DataEng Quest — service worker (PWA)
   Cache do app para abertura rápida/offline quando o navegador permite
   o escopo da página. Navegação é network-first: atualização nova
   sempre entra; o cache só segura a abertura sem internet. */
var CACHE = "dataeng-quest-v4";

function appRoot() {
  /* O SW mora na raiz do app; o escopo é a raiz. */
  return self.registration.scope.replace(/assets\/$/, "");
}
function shellUrls() {
  var root = appRoot();
  return [
    root,
    root + "index.html",
    root + "assets/manifest.webmanifest",
    root + "assets/style.css",
    root + "assets/content.js",
    root + "assets/app.js",
    root + "assets/icon-192.png",
    root + "assets/icon-512.png"
  ];
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) { return cache.addAll(shellUrls()); })
      .catch(function () { /* sem cache inicial, o fetch abaixo ainda popula */ })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.map(function (key) {
          return key === CACHE ? null : caches.delete(key);
        }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return; /* fontes externas: rede normal */

  if (req.mode === "navigate") {
    /* Página: rede primeiro (versão nova), cache como reserva offline */
    event.respondWith(
      fetch(req)
        .then(function (res) {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(appRoot() + "index.html", copy); });
          return res;
        })
        .catch(function () {
          return caches.match(appRoot() + "index.html")
            .then(function (cached) { return cached || caches.match(appRoot()); });
        })
    );
    return;
  }

  /* Ícones/manifesto: cache primeiro, rede atualiza em segundo plano */
  event.respondWith(
    caches.match(req).then(function (cached) {
      var network = fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      }).catch(function () { return cached; });
      return cached || network;
    })
  );
});
