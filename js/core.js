/* Çekirdek: depolama, ağ, eklenti (Stremio addon protokolü), kumanda navigasyonu.
   Eski webOS (Chromium 38+) için ES5 yazıldı. */
var App = window.App = {};
(function (A) {
  'use strict';

  // ---------- yardımcılar ----------
  A.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  A.$ = function (id) { return document.getElementById(id); };
  var toastT;
  A.toast = function (msg, ms) {
    var t = A.$('toast'); t.textContent = msg; t.className = '';
    clearTimeout(toastT); toastT = setTimeout(function () { t.className = 'hidden'; }, ms || 3000);
  };
  A.b64 = function (s) { return btoa(unescape(encodeURIComponent(s))); };

  // ---------- ayarlar ----------
  var KEY = 'tstv.v1';
  A.cfg = { addons: [], proxy: '', proxyAll: false, motor: '', motorAddon: '', bridgeUrl: '' };
  try { var saved = JSON.parse(localStorage.getItem(KEY) || 'null'); if (saved) for (var k in saved) A.cfg[k] = saved[k]; } catch (e) {}
  A.save = function () { localStorage.setItem(KEY, JSON.stringify(A.cfg)); };

  // ---------- proxy ----------
  A.proxify = function (url, headers) {
    var p = (A.cfg.proxy || '').replace(/\/+$/, '');
    if (!p) return url;
    var q = p + '/p?u=' + encodeURIComponent(url);
    if (headers && Object.keys(headers).length) q += '&h=' + encodeURIComponent(A.b64(JSON.stringify(headers)));
    return q;
  };

  // ---------- ağ ----------
  A.getJSON = function (url, timeout, direct) {
    if (!direct && A.cfg.proxyAll && A.cfg.proxy) url = A.proxify(url);
    return new Promise(function (res, rej) {
      var x = new XMLHttpRequest();
      x.open('GET', url, true);
      x.timeout = timeout || 25000;
      x.onload = function () {
        if (x.status < 200 || x.status >= 300) return rej(new Error('HTTP ' + x.status));
        try { res(JSON.parse(x.responseText)); } catch (e) { rej(new Error('Geçersiz JSON')); }
      };
      x.onerror = function () { rej(new Error('Bağlantı hatası (CORS/ağ)')); };
      x.ontimeout = function () { rej(new Error('Zaman aşımı')); };
      x.send();
    });
  };

  // ---------- eklentiler ----------
  A.addons = []; // {url, base, manifest, error}
  function baseOf(url) { return url.replace(/\/manifest\.json(\?.*)?$/, '').replace(/\/+$/, ''); }
  A.normalizeUrl = function (u) {
    u = (u || '').trim();
    if (!u) return '';
    u = u.replace(/^stremio:\/\//i, 'https://');
    if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
    if (!/\.json(\?.*)?$/.test(u)) u = u.replace(/\/+$/, '') + '/manifest.json';
    return u;
  };
  // Yerleşik kaynaklar (js/providers/*.js): TV'nin içinde çalışır, PC/sunucu gerekmez.
  // {url, manifest, catalog(type,id,search), meta(type,id), stream(type,id)} -> Promise
  A.localAddons = [];
  // Kaynak adresleri (siteler taşınınca GitHub'daki görev bu dosyayı kendisi günceller).
  A.SRC_URL = 'https://recepdanis.github.io/perde/kaynaklar.json';
  A.sources = function () {
    if (!A._srcP) A._srcP = A.getJSON(A.SRC_URL + '?t=' + Math.floor(Date.now() / 3600000), 8000)
      .then(function (c) { return c || {}; }, function () { return {}; });
    return A._srcP;
  };
  A.registerLocal = function (p) { p.local = true; p.base = p.url; p.error = null; A.localAddons.push(p); };
  A.loadAddons = function () {
    return Promise.all(A.cfg.addons.map(function (url) {
      var a = { url: url, base: baseOf(url), manifest: null, error: null };
      return A.getJSON(url, 15000).then(function (m) { a.manifest = m; return a; },
        function (e) { a.error = e.message; return a; });
    })).then(function (list) {
      var off = A.cfg.disabledLocal || [];
      A.addons = A.localAddons.filter(function (p) { return off.indexOf(p.url) < 0; }).concat(list);
      return A.addons;
    });
  };

  // resource: 'catalog'|'meta'|'stream'
  A.supports = function (a, resource, type, id) {
    var m = a.manifest; if (!m) return false;
    var res = m.resources || [];
    for (var i = 0; i < res.length; i++) {
      var r = res[i];
      var name = typeof r === 'string' ? r : r.name;
      if (name !== resource) continue;
      var types = (typeof r === 'object' && r.types) || m.types || [];
      if (type && types.length && types.indexOf(type) < 0) continue;
      var pre = (typeof r === 'object' && r.idPrefixes) || m.idPrefixes;
      if (id && pre && pre.length) {
        var ok = false;
        for (var j = 0; j < pre.length; j++) if (id.indexOf(pre[j]) === 0) ok = true;
        if (!ok) continue;
      }
      return true;
    }
    return false;
  };
  A.catalogs = function (search) {
    var out = [];
    A.addons.forEach(function (a) {
      if (!a.manifest) return;
      (a.manifest.catalogs || []).forEach(function (c) {
        var extra = c.extra || [];
        var hasSearch = false, required = false;
        extra.forEach(function (e) {
          if (e.name === 'search') hasSearch = true;
          else if (e.isRequired) required = true;
          if (e.name === 'search' && e.isRequired && !search) required = true;
        });
        (c.extraRequired || []).forEach(function (n) { if (n !== 'search' || !search) required = true; });
        if ((c.extraSupported || []).indexOf('search') >= 0) hasSearch = true;
        if (search ? (hasSearch && !(required && !hasSearch)) : !required) out.push({ addon: a, cat: c });
      });
    });
    return out;
  };
  function enc(s) { return encodeURIComponent(s); }
  A.fetchCatalog = function (a, c, search) {
    if (a.local) return a.catalog(c.type, c.id, search);
    var u = a.base + '/catalog/' + enc(c.type) + '/' + enc(c.id) + (search ? '/search=' + enc(search) : '') + '.json';
    return A.getJSON(u).then(function (r) { return r.metas || []; });
  };
  A.fetchMeta = function (type, id, prefer) {
    var list = A.addons.filter(function (a) { return A.supports(a, 'meta', type, id); });
    if (prefer) list.sort(function (x, y) { return (y === prefer) - (x === prefer); });
    var i = 0;
    function next() {
      if (i >= list.length) return Promise.reject(new Error('Detay bulunamadı'));
      var a = list[i++];
      if (a.local) return a.meta(type, id).then(function (m) { m._addon = a; return m; }, next);
      return A.getJSON(a.base + '/meta/' + enc(type) + '/' + enc(id) + '.json').then(function (r) {
        if (r && r.meta) { r.meta._addon = a; return r.meta; }
        return next();
      }, next);
    }
    return next();
  };
  // Her eklentiden kaynakları paralel çeker; her biri geldikçe onEach çağrılır.
  A.fetchStreams = function (type, id, onEach) {
    var list = A.addons.filter(function (a) { return A.supports(a, 'stream', type, id); });
    return Promise.all(list.map(function (a) {
      if (a.local) return a.stream(type, id).then(function (s) { onEach(a, s || [], null); }, function (e) { onEach(a, [], e); });
      return A.getJSON(a.base + '/stream/' + enc(type) + '/' + enc(id) + '.json', 60000).then(function (r) {
        onEach(a, (r && r.streams) || [], null);
      }, function (e) { onEach(a, [], e); });
    })).then(function () { return list.length; });
  };

  // ---------- kumanda navigasyonu ----------
  A.KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 461, ESC: 27, BKSP: 8,
    PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, RW: 412, RED: 403, SUBTITLE: 460 };
  A.focused = null;
  A.handlers = [];
  A.act = function (fn) { A.handlers.push(fn); return ' data-a="' + (A.handlers.length - 1) + '"'; };

  function visible(el) { return el.offsetParent !== null || el === document.body; }
  function scope() { var p = A.$('panel'); return p.className.indexOf('hidden') < 0 ? p : A.$('app'); }
  A.focus = function (el) {
    if (!el) return;
    if (A.focused) A.focused.className = A.focused.className.replace(/\s?\bon\b/g, '');
    A.focused = el; el.className += ' on';
    ensureVisible(el);
    if (A.onFocus) A.onFocus(el);
  };
  A.focusFirst = function (sel) {
    var root = scope();
    var el = (sel && root.querySelector(sel)) || root.querySelector('.f.sel') || root.querySelector('.f');
    A.focus(el);
  };
  function ensureVisible(el) {
    var p = el.parentNode;
    while (p && p !== document.body) {
      var cls = ' ' + p.className + ' ';
      if (cls.indexOf(' hscroll ') >= 0) {
        var l = el.offsetLeft - p.offsetLeft;
        var pad = 64;
        if (l - pad < p.scrollLeft) p.scrollLeft = Math.max(0, l - pad);
        else if (l + el.offsetWidth + pad > p.scrollLeft + p.clientWidth) p.scrollLeft = l + el.offsetWidth + pad - p.clientWidth;
      }
      if (cls.indexOf(' vscroll ') >= 0 || cls.indexOf(' episodes ') >= 0 || cls.indexOf(' list ') >= 0) {
        var er = el.getBoundingClientRect(), pr = p.getBoundingClientRect();
        var m = 40;
        if (er.top - m < pr.top) p.scrollTop -= (pr.top - er.top + m);
        else if (er.bottom + m > pr.bottom) p.scrollTop += (er.bottom - pr.bottom + m);
      }
      p = p.parentNode;
    }
  }
  A.move = function (dir) {
    var cur = A.focused;
    var root = scope();
    if (!cur || !root.contains(cur) || !visible(cur)) return A.focusFirst();
    var c = cur.getBoundingClientRect();
    var cx = c.left + c.width / 2, cy = c.top + c.height / 2;
    var els = root.querySelectorAll('.f'), best = null, bs = Infinity;
    for (var i = 0; i < els.length; i++) {
      var el = els[i]; if (el === cur || !visible(el)) continue;
      var r = el.getBoundingClientRect();
      var dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy, p, s;
      if (dir === 'right') { if (r.left < c.left + c.width * 0.5 || dx <= 0) continue; p = dx; s = Math.abs(dy); }
      else if (dir === 'left') { if (r.right > c.right - c.width * 0.5 || dx >= 0) continue; p = -dx; s = Math.abs(dy); }
      else if (dir === 'down') { if (r.top < c.top + c.height * 0.5 || dy <= 0) continue; p = dy; s = Math.abs(dx); }
      else { if (r.bottom > c.bottom - c.height * 0.5 || dy >= 0) continue; p = -dy; s = Math.abs(dx); }
      var score = (dir === 'left' || dir === 'right') ? p + s * 4 : p + s * 1.5;
      if (score < bs) { bs = score; best = el; }
    }
    if (best) A.focus(best);
  };
  A.activate = function (el) {
    if (!el) return;
    if (el.tagName === 'INPUT') { el.focus(); return; }
    var id = el.getAttribute('data-a');
    if (id != null && A.handlers[id]) A.handlers[id](el);
  };
})(App);
