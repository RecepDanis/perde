/* DiziYou: TV'nin içinde çalışan yerleşik kaynak (PC veya sunucu gerekmez).
   CloudStream'deki DiziYou eklentisinin mantığının JavaScript karşılığı.
   Site, video ve altyazı dosyaları CORS izni verdiği için her şey doğrudan uygulamadan yapılır. */
(function (A) {
  'use strict';
  var KEY = 'tstv.diziyou.base';
  var base = localStorage.getItem(KEY) || 'https://www.diziyou.love';
  var cache = {};
  // Güncel adres: GitHub'daki kaynaklar.json (otomatik güncellenir). Kayıtlı eski adresler yeni alana çevrilir.
  function ready() {
    return A.sources().then(function (c) {
      var b = c.diziyou && c.diziyou.base;
      if (b && !ready.done) { base = b.replace(/\/+$/, ''); ready.done = true; }
    });
  }
  function rehost(u) { return u.replace(/^https?:\/\/(www\.)?diziyou\.[a-z]+/i, base); }

  function abs(u) {
    if (!u) return '';
    if (/^https?:\/\//i.test(u)) return u;
    if (u.indexOf('//') === 0) return 'https:' + u;
    return base + (u.charAt(0) === '/' ? '' : '/') + u;
  }
  function txt(el) { return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }
  function attr(el, a) { return el ? (el.getAttribute(a) || '') : ''; }
  function $$(root, sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); }

  // Sayfayı indirip DOM'a çevirir. Alan adı değişip yönlendirme olursa yeni adresi hatırlar.
  function page(url, ttl) {
    var c = cache[url];
    if (c && Date.now() - c.t < (ttl || 10 * 60000)) return Promise.resolve(c.doc);
    return new Promise(function (res, rej) {
      var x = new XMLHttpRequest();
      x.open('GET', url, true);
      x.timeout = 25000;
      x.onload = function () {
        if (x.status < 200 || x.status >= 300) return rej(new Error('DiziYou yanıt vermedi (HTTP ' + x.status + ')'));
        var m = (x.responseURL || '').match(/^(https?:\/\/[^\/]+)/);
        if (m && m[1] !== base && /diziyou/i.test(m[1])) { base = m[1]; localStorage.setItem(KEY, base); }
        var doc = new DOMParser().parseFromString(x.responseText, 'text/html');
        cache[url] = { t: Date.now(), doc: doc };
        res(doc);
      };
      x.onerror = function () { rej(new Error('DiziYou sitesine ulaşılamadı')); };
      x.ontimeout = function () { rej(new Error('DiziYou zaman aşımı')); };
      x.send();
    });
  }

  // ---------- liste öğeleri ----------
  function seriesId(url) { return 'dzy:s:' + url; }
  function fromSeriesCard(el) {
    var a = el.querySelector('a'); if (!a) return null;
    var img = el.querySelector('div.cat-img-main img') || el.querySelector('img');
    var name = attr(a, 'title') || txt(el.querySelector('div.cat-title-main')) || attr(img, 'alt');
    return { id: seriesId(abs(attr(a, 'href'))), type: 'series', name: name, poster: abs(attr(img, 'data-src') || attr(img, 'src')) };
  }
  function fromEpisodeCard(el) {
    var a = el.querySelector('a'); if (!a) return null;
    var href = abs(attr(a, 'href'));
    var series = href.replace(/-\d+-sezon-\d+-bolum\/?$/, '/');
    var img = el.querySelector('img.lazy') || el.querySelector('img[alt]');
    return { id: seriesId(series), type: 'series', name: attr(a, 'title') || attr(img, 'alt'),
      poster: abs(attr(img, 'data-src') || attr(img, 'src')), posterShape: 'landscape' };
  }
  function uniq(list) {
    var seen = {}, out = [];
    list.forEach(function (m) { if (m && m.name && !seen[m.id + m.name]) { seen[m.id + m.name] = 1; out.push(m); } });
    return out;
  }

  var SECTIONS = [
    { id: 'son-bolumler', name: 'Popüler Dizilerden Son Bölümler', sel: 'div.dsmobil div.listepisodes', ep: true },
    { id: 'son-eklenen', name: 'Son Eklenen Diziler', sel: 'div.dsmobil2 div#list-series-main' },
    { id: 'efsane', name: 'Efsane Diziler', sel: 'div.incontent div#list-series-main' },
    { id: 'dikkat', name: 'Dikkat Çeken Diziler', sel: 'div.incontentyeni div#list-series-main' }
  ];

  function catalog(type, id, search) {
    return ready().then(function () { return catalog2(type, id, search); });
  }
  function catalog2(type, id, search) {
    if (id === 'diziyou-ara') {
      if (!search) return Promise.resolve([]);
      return page(base + '/?s=' + encodeURIComponent(search), 5 * 60000).then(function (doc) {
        return uniq($$(doc, 'div#list-series').map(function (el) {
          var a = el.querySelector('div#categorytitle a'), img = el.querySelector('img');
          if (!a) return null;
          return { id: seriesId(abs(attr(a, 'href'))), type: 'series', name: txt(a), poster: abs(attr(img, 'data-src') || attr(img, 'src')) };
        }));
      });
    }
    var sec = SECTIONS.filter(function (s) { return 'diziyou-' + s.id === id; })[0];
    if (!sec) return Promise.resolve([]);
    return page(base + '/').then(function (doc) {
      return uniq($$(doc, sec.sel).map(sec.ep ? fromEpisodeCard : fromSeriesCard));
    });
  }

  // ---------- detay ----------
  function metaInfo(doc, label) {
    var spans = $$(doc, 'span.dizimeta');
    for (var i = 0; i < spans.length; i++) {
      if (txt(spans[i]).indexOf(label) < 0) continue;
      var n = spans[i].nextSibling;
      while (n && n.nodeType === 3 && !n.textContent.trim()) n = n.nextSibling;
      return n && n.nodeType === 3 ? n.textContent.trim() : '';
    }
    return '';
  }
  function meta(type, id) {
    return ready().then(function () { return page(rehost(id.replace(/^dzy:s:/, ''))); }).then(function (doc) {
      var desc = doc.querySelector('div.diziyou_desc'), d = '';
      if (desc) for (var c = desc.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) d += c.textContent;
      var poster = abs(attr(doc.querySelector('div.category_image img'), 'src'));
      var imdb = (txt(doc.querySelector('.imdb-logo')).match(/[\d.]+/) || [])[0];
      var videos = [];
      $$(doc, 'a').forEach(function (a) {
        var top = a.querySelector('div.bolumust'); if (!top) return;
        var head = txt(a.querySelector('div.baslik'));
        var se = head.match(/(\d+)\. Sezon/), ep = head.match(/(\d+)\. Bölüm/);
        var name = txt(a.querySelector('div.bolumismi')).replace(/^\(|\)$/g, '');
        var e = ep ? +ep[1] : videos.length + 1;
        videos.push({ id: 'dzy:e:' + abs(attr(a, 'href')), season: se ? +se[1] : 1, episode: e,
          title: name && !/^\d+\. Bölüm$/.test(name) ? name : e + '. Bölüm', released: txt(a.querySelector('div.tarih')) });
      });
      return {
        id: id, type: 'series', name: txt(doc.querySelector('h1')).replace(/^\s+/, ''),
        poster: poster, background: poster, description: d.replace(/\s+/g, ' ').trim(),
        releaseInfo: metaInfo(doc, 'Yapım Yılı'), imdbRating: imdb,
        genres: $$(doc, 'div.genres a').map(txt), videos: videos
      };
    });
  }

  // ---------- video ----------
  function streams(type, id) {
    return ready().then(function () { return page(rehost(id.replace(/^dzy:e:/, '')), 60000); }).then(function (doc) {
      var src = attr(doc.querySelector('iframe#diziyouPlayer'), 'src');
      var item = (src.match(/\/([^\/]+)\.html/) || [])[1];
      if (!item) throw new Error('Bu bölümde oynatıcı bulunamadı');
      var storage = base.replace('www', 'storage');
      var opts = $$(doc, 'span.diziyouOption').map(function (s) { return s.id; });
      if (!opts.length) opts = ['turkceAltyazili'];
      var subs = [];
      if (opts.indexOf('turkceAltyazili') >= 0) subs.push({ id: 'tr', lang: 'Türkçe', url: storage + '/subtitles/' + item + '/tr.vtt' });
      if (opts.indexOf('ingilizceAltyazili') >= 0) subs.push({ id: 'en', lang: 'English', url: storage + '/subtitles/' + item + '/en.vtt' });
      var out = [];
      if (opts.indexOf('turkceAltyazili') >= 0 || opts.indexOf('ingilizceAltyazili') >= 0)
        out.push({ name: 'DiziYou\nOrijinal dil', title: subs.length ? 'Altyazı: ' + subs.map(function (s) { return s.lang; }).join(', ') : '',
          url: storage + '/episodes/' + item + '/play.m3u8', subtitles: subs });
      if (opts.indexOf('turkceDublaj') >= 0)
        out.push({ name: 'DiziYou\nTürkçe Dublaj', title: 'Türkçe ses', url: storage + '/episodes/' + item + '_tr/play.m3u8', subtitles: [] });
      return out;
    });
  }

  A.registerLocal({
    url: 'yerlesik:diziyou',
    manifest: {
      id: 'tr.perde.diziyou', name: 'DiziYou', version: '1.0.0',
      resources: ['catalog', 'meta', 'stream'], types: ['series'], idPrefixes: ['dzy:'],
      catalogs: SECTIONS.map(function (s) { return { type: 'series', id: 'diziyou-' + s.id, name: s.name }; })
        .concat([{ type: 'series', id: 'diziyou-ara', name: 'DiziYou', extra: [{ name: 'search', isRequired: true }] }])
    },
    catalog: catalog, meta: meta, stream: streams
  });
})(App);
