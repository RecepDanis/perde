/* Ekranlar: ana sayfa, arama, detay, kaynak paneli, eklenti/ayar yönetimi. */
(function (A) {
  'use strict';
  var esc = A.esc, act = A.act;
  A.nav = function (k) { return nav(k); };
  A.mount = function (h, f) { return mount(h, f); };
  A.stack = [];
  A.token = 0;

  function mount(html, focusSel) {
    A.token++; A.focused = null; A.moved = false; A.onFocus = null; A.cards = [];
    A.$('app').innerHTML = html;
    A.focusFirst(focusSel);
  }
  function show(screen) { A.handlers = []; screen(); } // önce sıfırla, sonra çiz
  A.go = function (screen) { A.stack.push(screen); show(screen); };
  A.back = function () {
    if (A.$('panel').className.indexOf('hidden') < 0) return A.closePanel();
    if (A.stack.length > 1) { A.stack.pop(); show(A.stack[A.stack.length - 1]); return true; }
    return false;
  };

  function nav(active) {
    function b(label, key, fn) { return '<span class="f btn' + (active === key ? ' sel' : '') + '"' + act(fn) + '>' + label + '</span>'; }
    // Sekmeler: Geri tuşu her sekmeden ana sayfaya döner, ana sayfadan çıkışa.
    function tab(screen) { A.stack = screen === A.home ? [] : [A.home]; A.go(screen); }
    return '<div class="nav"><span class="brand"><img src="icon.png" alt=""><b>Perde</b></span>' +
      b('Ana Sayfa', 'home', function () { tab(A.home); }) +
      b('Filmler', 'movie', function () { tab(A.browseMovie); }) +
      b('Diziler', 'series', function () { tab(A.browseSeries); }) +
      b('Canlı TV', 'tv', function () { tab(A.browseTv); }) +
      b('Ara', 'search', function () { tab(A.search); }) +
      b('Ayarlar', 'settings', function () { tab(A.settings); }) + '</div>';
  }

  function card(m, addon) {
    var shape = m.posterShape === 'landscape' ? ' wide' : (m.posterShape === 'square' || m.type === 'tv' ? ' square' : '');
    var bg = m.poster ? ' style="background-image:url(\'' + esc(m.poster) + '\')"' : '';
    A.cards.push({ m: m, addon: addon });
    return '<div class="f card' + shape + '" data-c="' + (A.cards.length - 1) + '"' + act(function () {
      A.go(function () { A.detail(m.type, m.id, addon, m); });
    }) + '><div class="poster"' + bg + '>' + (m.poster ? '' : '<span>' + esc(m.name) + '</span>') +
      (m.progress ? '<i class="pb"><i style="width:' + Math.round(m.progress * 100) + '%"></i></i>' : '') +
      '</div><div class="t">' + esc(m.name) + '</div></div>';
  }

  // ---------- Ana sayfa vitrini: odaktaki içeriğin büyük önizlemesi ----------
  var heroCache = {}, heroT = null, TYPES = { movie: 'Film', series: 'Dizi', tv: 'Canlı TV', anime: 'Anime' };
  function heroShow(c) {
    var m = c.m, h = A.$('hero'); if (!h) return;
    var full = heroCache[m.id] || {};
    var bg = full.background || m.background || full.poster || m.poster || '';
    var hb = A.$('hbg');
    if (hb.getAttribute('data-u') !== bg) {
      hb.setAttribute('data-u', bg); hb.className = 'hbg';
      hb.style.backgroundImage = bg ? "url('" + bg.replace(/'/g, '%27') + "')" : 'none';
      setTimeout(function () { hb.className = 'hbg in'; }, 30);
    }
    h.className = 'hero' + (m.type === 'tv' ? ' logo' : '');
    A.$('ht').textContent = full.name || m.name || '';
    var info = [TYPES[m.type] || m.type, full.releaseInfo || m.releaseInfo, full.runtime, (full.genres || []).slice(0, 3).join(', '),
      full.imdbRating ? 'IMDb ' + full.imdbRating : '', c.addon && c.addon.manifest ? c.addon.manifest.name : ''].filter(Boolean);
    A.$('hm').innerHTML = info.map(function (x, i) { return i === 0 ? '<span class="pill">' + esc(x) + '</span>' : esc(x); }).join('<i>•</i>');
    A.$('hd').textContent = [m.description, full.description].filter(Boolean).join('  —  ');
    clearTimeout(heroT);
    if (!heroCache[m.id] && m.type !== 'tv') heroT = setTimeout(function () {
      A.fetchMeta(m.type, m.id, c.addon).then(function (meta) {
        heroCache[m.id] = meta;
        var f = A.focused, i = f && f.getAttribute('data-c');
        if (i != null && A.cards[i] && A.cards[i].m.id === m.id) heroShow(A.cards[i]);
      }, function () { heroCache[m.id] = {}; });
    }, 450);
  }
  function homeFocus(el) {
    var i = el.getAttribute && el.getAttribute('data-c');
    if (i != null && A.cards[i]) heroShow(A.cards[i]);
  }

  function fillRow(rowEl, entry, search, tok) {
    A.fetchCatalog(entry.addon, entry.cat, search).then(function (metas) {
      if (tok !== A.token) return;
      var h = rowEl.querySelector('.hscroll');
      if (!metas.length) { if (search) rowEl.parentNode.removeChild(rowEl); else h.innerHTML = '<div class="empty">İçerik yok</div>'; return; }
      h.innerHTML = metas.slice(0, entry.limit || 40).map(function (m) { return card(m, entry.addon); }).join('');
      if (!A.focused || !document.body.contains(A.focused) || (!A.moved && !A.$('main').querySelector('.card.on'))) A.focusFirst('.card');
    }, function (e) {
      if (tok !== A.token) return;
      if (search) { rowEl.parentNode.removeChild(rowEl); return; }
      rowEl.querySelector('.hscroll').innerHTML = '<div class="empty">Hata: ' + esc(e.message) + '</div>';
    });
  }

  // Satırlar: arama dışında yalnızca ilk 3 satır hemen yüklenir; diğerleri odak yaklaştıkça (TV'yi yormamak için).
  var pending = [];
  function rows(container, list, search, limit) {
    var tok = A.token;
    container.innerHTML = list.map(function (e, i) {
      var name = String(e.cat.name || e.cat.id).replace(/^[^·]{2,30} · /, '');
      return '<div class="row" id="row' + i + '"><h2>' + esc(name) + '<small>' + esc(e.addon.manifest.name) + '</small></h2><div class="hscroll"><div class="loading">Yükleniyor…</div></div></div>';
    }).join('');
    pending = [];
    list.forEach(function (e, i) {
      e.limit = limit;
      if (search || i < 3) fillRow(A.$('row' + i), e, search, tok);
      else pending[i] = e;
    });
  }
  function loadNear(el) {
    var r = el; while (r && r !== document && !/(^|\s)row(\s|$)/.test(r.className || '')) r = r.parentNode;
    var n = r && r.id && /^row(\d+)$/.test(r.id) ? +r.id.slice(3) : (r && r !== document ? -1 : null);
    if (n == null) return;
    for (var i = 0; i <= n + 2 && i < pending.length; i++) {
      if (pending[i]) { var e = pending[i]; pending[i] = null; fillRow(A.$('row' + i), e, null, A.token); }
    }
  }
  function screenFocus(el) { homeFocus(el); loadNear(el); }
  function heroHtml() {
    return '<div class="hero" id="hero"><div class="hbg" id="hbg"></div><div class="hfade"></div><div class="hinfo">' +
      '<h1 id="ht"></h1><div class="hmeta" id="hm"></div><div class="hdesc" id="hd"></div></div></div>';
  }

  // Ana sayfada her kaynaktan yalnızca güncel satırlar gösterilir; geri kalanı sekmelerde.
  var HOME_CATS = ['diziyou-son-bolumler', 'kfx-yeni-film', 'ps-yeni', 'kfx-yeni-dizi', 'diziyou-son-eklenen', 'ctv-General'];
  function homeCats() {
    var all = A.catalogs(false), out = [];
    HOME_CATS.forEach(function (id) { all.forEach(function (e) { if (e.cat.id === id) out.push(e); }); });
    A.addons.forEach(function (a) {
      if (a.local) return;
      var first = all.filter(function (e) { return e.addon === a; })[0];
      if (first) out.push(first);
    });
    return out;
  }

  // ---------- Sekmeler: Filmler / Diziler / Canlı TV ----------
  function browse(type, title) {
    mount(nav(type) + heroHtml() + '<div class="vscroll home" id="main"><div class="loading">Yükleniyor…</div></div>');
    A.onFocus = screenFocus;
    var tok = A.token;
    A.loadAddons().then(function () {
      if (tok !== A.token) return;
      var list = A.catalogs(false).filter(function (e) {
        return type === 'tv' ? (e.cat.type === 'tv' || e.cat.type === 'channel') : e.cat.type === type;
      });
      if (!list.length) { A.$('main').innerHTML = '<div class="page"><p class="help">' + title + ' için kaynak yok.</p></div>'; return; }
      rows(A.$('main'), list, null, type === 'tv' ? 80 : 40);
    });
  }
  A.browseMovie = function () { browse('movie', 'Film'); };
  A.browseSeries = function () { browse('series', 'Dizi'); };
  A.browseTv = function () { browse('tv', 'Canlı TV'); };

  // ---------- Ana sayfa ----------
  A.home = function () {
    mount(nav('home') + heroHtml() + '<div class="vscroll home" id="main"><div class="loading">Eklentiler yükleniyor…</div></div>');
    A.onFocus = screenFocus;
    var tok = A.token;
    A.loadAddons().then(function () {
      if (tok !== A.token) return;
      var main = A.$('main');
      if (!A.addons.length) {
        main.innerHTML = '<div class="page"><h2>Hoş geldin!</h2><p class="help">Henüz içerik kaynağı yok. ' +
          'Eklentiler &amp; Ayarlar ekranında <b>+ TurkSinema</b> gibi bir depo ekle. CloudStream depoları PC’deki ' +
          '<b>Perde Motoru</b> ile çalışır; uygulama motoru ağda kendisi bulur.</p>' +
          '<span class="f btn primary"' + act(function () { A.go(A.settings); }) + '>Eklenti ekle</span></div>';
        return A.focusFirst('.page .f');
      }
      var cats = A.catalogs(false);
      var errs = A.addons.filter(function (a) { return a.error; });
      if (!cats.length) {
        var motorDown = errs.some(function (a) { return a.url === A.cfg.motorAddon; });
        var motorEmpty = !motorDown && A.cfg.motorAddon && A.cfg.addons.length === 1;
        if (motorDown || motorEmpty) {
          main.innerHTML = '<div class="page"><h2>' + (motorDown ? 'PC motoruna ulaşılamıyor' : 'Motorda kurulu eklenti yok') + '</h2><p class="help">' +
            (motorDown ? 'PC açık mı? Perde Motoru çalışıyor mu? PC’nin IP adresi değiştiyse Ayarlar’dan motoru yeniden bul.'
              : 'Ayarlar ekranında bir depo ekle (ör. <b>+ TurkSinema</b>); motor eklentileri kendisi kurar.') + '</p>' +
            '<span class="f btn primary"' + act(function () { A.stack = []; A.go(A.home); }) + '>Tekrar dene</span>&nbsp;' +
            '<span class="f btn"' + act(function () { A.go(A.settings); }) + '>Ayarlar</span></div>';
          return A.focusFirst('.page .f');
        }
        main.innerHTML = '<div class="page"><p class="help">Katalog bulunamadı.' +
          (errs.length ? ' Bağlanamayan eklenti: ' + errs.map(function (a) { return esc(a.url) + ' (' + esc(a.error) + ')'; }).join(', ') : '') + '</p></div>';
        return;
      }
      if (errs.length) A.toast(errs.length + ' eklentiye bağlanılamadı', 4000);
      var cont = A.watchList().slice(0, 20);
      main.innerHTML = (cont.length ? '<div class="row"><h2>İzlemeye Devam Et<small>kaldığın yerden</small></h2><div class="hscroll">' +
        cont.map(function (w) {
          var ad = A.addons.filter(function (a) { return a.url === w.meta.addon; })[0];
          var ep = w.title && w.title.indexOf(' — ') > 0 ? w.title.split(' — ').pop() : '';
          return card({ type: w.meta.type, id: w.meta.id, name: w.meta.name + (ep ? ' · ' + ep : ''), poster: w.meta.poster,
            progress: w.d ? w.t / w.d : 0, description: 'Kaldığın yer: ' + Math.floor(w.t / 60) + '. dakika' + (ep ? ' · ' + ep : '') }, ad);
        }).join('') + '</div></div>' : '') + '<div id="rowsbox"></div>';
      rows(A.$('rowsbox'), homeCats(), null, 20);
      if (cont.length) A.focusFirst('.card');
    });
  };

  // ---------- Arama ----------
  var lastQuery = '';
  A.search = function () {
    mount(nav('search') + '<div class="vscroll" id="main"><div class="page"><div class="formrow">' +
      '<input class="f inp" id="q" placeholder="Film / dizi ara…" value="' + esc(lastQuery) + '">' +
      '<span class="f btn primary"' + act(run) + '>Ara</span></div></div><div id="results"></div></div>', '#q');
    var q = A.$('q');
    q.onkeydown = function (e) { if (e.keyCode === 13) { e.stopPropagation(); e.preventDefault(); q.blur(); run(); } };
    function run() {
      lastQuery = q.value.trim();
      if (!lastQuery) return;
      var cats = A.catalogs(true);
      if (!cats.length) { A.$('results').innerHTML = '<div class="empty">Arama destekleyen eklenti yok.</div>'; return; }
      rows(A.$('results'), cats, lastQuery, 40);
    }
    if (!A.addons.length) A.loadAddons().then(function () { if (lastQuery) run(); });
    else if (lastQuery) run();
  };

  // ---------- Detay ----------
  A.detail = function (type, id, addon, preview) {
    var m = preview || { name: '' };
    mount('<div class="detail-bg" id="dbg"></div><div class="detail" id="det"><h1>' + esc(m.name) + '</h1><div class="loading">Detay yükleniyor…</div></div>');
    var tok = A.token;
    A.fetchMeta(type, id, addon).then(function (meta) { if (tok === A.token) drawDetail(type, meta); },
      function () { if (tok === A.token) drawDetail(type, { id: id, type: type, name: m.name, poster: m.poster, description: m.description }); });
  };

  var selSeason = {};
  function drawDetail(type, meta) {
    A.handlers = []; A.focused = null;
    A.curMeta = { type: type, id: meta.id, name: meta.name, poster: meta.poster || '', addon: meta._addon ? meta._addon.url : '' };
    if (meta.background || meta.poster) A.$('dbg').style.backgroundImage = "url('" + (meta.background || meta.poster).replace(/'/g, '%27') + "')";
    var info = [meta.releaseInfo || meta.year, meta.runtime, (meta.genres || meta.genre || []).slice(0, 4).join(', '),
      meta.imdbRating ? 'IMDb ' + meta.imdbRating : ''].filter(Boolean).join('  ·  ');
    var videos = (meta.videos || []).filter(function (v) { return v.id; });
    var html = '<h1>' + esc(meta.name) + '</h1><div class="meta-line">' + esc(info) + '</div>' +
      '<div class="desc">' + esc(meta.description || '') + '</div><div class="actions">';
    if (!videos.length || type === 'movie') {
      html += '<span class="f btn primary"' + act(function () { A.openStreams(type, videos.length === 1 ? videos[0].id : meta.id, meta.name); }) + '>▶ Kaynakları Getir</span>';
    }
    html += '<span class="f btn"' + act(A.back) + '>Geri</span></div>';
    var seasons = [];
    if (videos.length > 1 || (videos.length && type !== 'movie')) {
      videos.forEach(function (v) { var s = v.season == null ? 0 : v.season; if (seasons.indexOf(s) < 0) seasons.push(s); });
      seasons.sort(function (a, b) { return (a === 0) - (b === 0) || a - b; });
      var cur = selSeason[meta.id] != null && seasons.indexOf(selSeason[meta.id]) >= 0 ? selSeason[meta.id] : seasons[0];
      selSeason[meta.id] = cur;
      if (seasons.length > 1) {
        html += '<div class="seasons">' + seasons.map(function (s) {
          return '<span class="f btn' + (s === cur ? ' sel' : '') + '"' + act(function () { selSeason[meta.id] = s; drawDetail(type, meta); A.focusFirst('.seasons .sel'); }) +
            '>' + (s === 0 ? 'Özel' : s + '. Sezon') + '</span>';
        }).join('') + '</div>';
      }
      html += '<div class="episodes">' + videos.filter(function (v) { return (v.season == null ? 0 : v.season) === cur; }).map(function (v, i) {
        var title = v.title || v.name || ('Bölüm ' + (v.episode || v.number || i + 1));
        var w = A.watchGet(v.id), mark = w ? (w.done ? ' ✓' : ' ▶ ' + Math.round(w.t / 60) + '. dk') : '';
        return '<div class="f ep"' + act(function () { A.openStreams(type, v.id, meta.name + ' — ' + title); }) + '><span class="n">' +
          esc(v.episode != null ? v.episode : (v.number != null ? v.number : i + 1)) + '</span><span class="et">' + esc(title) + (mark ? '<b class="wm">' + esc(mark) + '</b>' : '') +
          '</span><span class="ed">' + esc(/^\d{4}-\d\d-\d\dT/.test(v.released || '') ? v.released.slice(0, 10) : (v.released || '')) + '</span></div>';
      }).join('') + '</div>';
    }
    A.$('det').innerHTML = html;
    A.focusFirst(videos.length > 1 ? '.ep' : '.actions .f');
  }

  // ---------- Kaynak paneli ----------
  A.closePanel = function () {
    A.panelToken = (A.panelToken || 0) + 1; A.$('panel').className = 'hidden'; A.$('panel').innerHTML = '';
    A.focused = null; A.focusFirst(A.lastFocusSel);
    if (A.lastFocusEl && document.body.contains(A.lastFocusEl)) A.focus(A.lastFocusEl);
    return true;
  };
  A.openStreams = function (type, id, title) {
    A.lastFocusEl = A.focused;
    var ctx = { vid: id, meta: A.curMeta && A.curMeta.type === type ? A.curMeta : null };
    var p = A.$('panel'); p.className = '';
    p.innerHTML = '<h2>Kaynaklar</h2><div class="sub" id="psub">' + esc(title) + ' · aranıyor…</div><div class="list" id="plist"></div>';
    var tok = ++A.panelToken || (A.panelToken = 1), count = 0, done = 0;
    var listEl = A.$('plist');
    A.fetchStreams(type, id, function (addon, streams, err) {
      if (tok !== A.panelToken) return;
      done++;
      streams.forEach(function (s) {
        count++;
        var playable = !!s.url;
        var name = s.name || addon.manifest.name, desc = s.title || s.description || '';
        var div = document.createElement('div');
        div.className = 'f src' + (playable ? '' : ' disabled');
        div.setAttribute('data-a', A.handlers.length);
        A.handlers.push(function () {
          if (!playable) return A.toast(s.infoHash ? 'Torrent kaynakları desteklenmiyor' : 'Bu kaynak oynatılamıyor');
          A.play(s, title, addon, ctx);
        });
        div.innerHTML = '<div class="sn">' + (s.behaviorHints && s.behaviorHints.notWebReady ? '<span class="tag">!</span>' : '') + esc(name) +
          '</div>' + (desc ? '<div class="st">' + esc(desc) + '</div>' : '');
        listEl.appendChild(div);
      });
      if (count && (!A.focused || !p.contains(A.focused))) A.focusFirst('.src');
      A.$('psub').textContent = title + ' · ' + count + ' kaynak' + (err ? '' : '');
    }).then(function (n) {
      if (tok !== A.panelToken) return;
      if (!n) A.$('psub').textContent = 'Bu içerik için kaynak sağlayan eklenti yok.';
      else if (!count) A.$('psub').textContent = title + ' · kaynak bulunamadı';
    });
  };

})(App);
