/* Canlı TV: iptv-org'un herkese açık Türkiye kanal listesi (yalnızca ücretsiz yayınlar).
   Liste GitHub Pages'ten gelir (CORS izni var). Bazı kanallar zaman zaman kapalı olabilir. */
(function (A) {
  'use strict';
  var LIST = 'https://iptv-org.github.io/iptv/countries/tr.m3u';
  var GROUPS = { General: 'Genel', News: 'Haber', Entertainment: 'Eğlence', Sports: 'Spor', Kids: 'Çocuk', Music: 'Müzik',
    Documentary: 'Belgesel', Movies: 'Film', Religious: 'Dini', Culture: 'Kültür', Education: 'Eğitim', Business: 'Ekonomi',
    Lifestyle: 'Yaşam', Cooking: 'Yemek', Travel: 'Gezi', Series: 'Dizi', Auto: 'Otomobil', Comedy: 'Komedi', Undefined: 'Diğer' };
  var chans = null, at = 0;

  // Türkiye listesi + Türkçe yayın yapan yurt dışı kanalları; aynı yayın adresi bir kez alınır.
  var LISTS = [LIST, 'https://iptv-org.github.io/iptv/languages/tur.m3u'];
  function hash(u) { var h = 0; for (var i = 0; i < u.length; i++) h = (h * 31 + u.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  function fetchList(url) {
    return new Promise(function (res) {
      var x = new XMLHttpRequest();
      x.open('GET', url, true); x.timeout = 20000;
      x.onload = function () { res(x.status === 200 ? x.responseText : ''); };
      x.onerror = x.ontimeout = function () { res(''); };
      x.send();
    });
  }
  function load() {
    if (chans && Date.now() - at < 30 * 60000) return Promise.resolve(chans);
    var olu = {};
    return A.sources().then(function (s) {
      if (s.canlitv && s.canlitv.lists && s.canlitv.lists.length) LISTS = s.canlitv.lists;
      // GitHub'daki görev 6 saatte bir kapalı kanalları işaretler; onlar listede gösterilmez.
      ((s.canlitv && s.canlitv.olu) || []).forEach(function (u) { olu[u] = 1; });
      return Promise.all(LISTS.map(fetchList));
    }).then(function (texts) {
      var out = [], seen = {};
      texts.forEach(function (t, li) {
        var cur = null;
        t.split(/\r?\n/).forEach(function (l) {
          if (l.indexOf('#EXTINF') === 0) {
            var name = l.replace(/^#EXTINF[^,"]*(?:"[^"]*"[^,"]*)*,/, '').replace(/\s*\[.*?\]\s*/g, ' ').replace(/\s*\(\d+p\)/, '').trim();
            var g = (l.match(/group-title="([^"]*)"/) || [])[1] || 'Undefined';
            cur = { name: name, logo: (l.match(/tvg-logo="([^"]*)"/) || [])[1] || '', group: g.split(';')[0], abroad: li > 0 };
          } else if (cur && /^https?:\/\//.test(l.trim())) {
            cur.url = l.trim();
            if (!seen[cur.url] && !olu[cur.url]) { seen[cur.url] = 1; cur.id = 'ctv:' + hash(cur.url); out.push(cur); }
            cur = null;
          }
        });
      });
      if (!out.length) throw new Error('Kanal listesine ulaşılamadı');
      chans = out; at = Date.now(); return out;
    });
  }
  function find(id) { return load().then(function (l) { return l.filter(function (c) { return c.id === id; })[0]; }); }
  function card(c) { return { id: c.id, type: 'tv', name: c.name, poster: c.logo, posterShape: 'square' }; }

  var CATS = [
    { id: 'ctv-hepsi', name: 'Canlı TV · Tüm Kanallar' },
    { id: 'ctv-General', name: 'Canlı TV · Ulusal' },
    { id: 'ctv-News', name: 'Canlı TV · Haber' },
    { id: 'ctv-Kids', name: 'Canlı TV · Çocuk' },
    { id: 'ctv-Sports', name: 'Canlı TV · Spor' },
    { id: 'ctv-Music', name: 'Canlı TV · Müzik' },
    { id: 'ctv-Documentary', name: 'Canlı TV · Belgesel' },
    { id: 'ctv-Religious', name: 'Canlı TV · Dini' },
    { id: 'ctv-yurtdisi', name: 'Canlı TV · Yurt Dışı (Türkçe)' },
    { id: 'ctv-Undefined', name: 'Canlı TV · Yerel ve Diğer' }
  ];
  function catalog(type, id, search) {
    return load().then(function (l) {
      if (id === 'ctv-ara') {
        var q = (search || '').toLocaleLowerCase('tr');
        return q ? l.filter(function (c) { return c.name.toLocaleLowerCase('tr').indexOf(q) >= 0; }).map(card) : [];
      }
      var g = id.replace(/^ctv-/, '');
      return l.filter(function (c) { return g === 'hepsi' ? !c.abroad : g === 'yurtdisi' ? c.abroad : (c.group === g && !c.abroad); }).map(card);
    });
  }
  function meta(type, id) {
    return find(id).then(function (c) {
      if (!c) throw new Error('Kanal bulunamadı');
      return { id: id, type: 'tv', name: c.name, poster: c.logo, posterShape: 'square', background: '',
        description: 'Canlı yayın · ' + (GROUPS[c.group] || c.group), genres: [GROUPS[c.group] || c.group] };
    });
  }
  function streams(type, id) {
    return find(id).then(function (c) { return c ? [{ name: 'Canlı TV\nCanlı yayın', title: c.name, url: c.url, subtitles: [] }] : []; });
  }

  A.registerLocal({
    url: 'yerlesik:canlitv',
    manifest: {
      id: 'tr.perde.canlitv', name: 'Canlı TV', version: '1.0.0',
      resources: ['catalog', 'meta', 'stream'], types: ['tv'], idPrefixes: ['ctv:'],
      catalogs: CATS.map(function (c) { return { type: 'tv', id: c.id, name: c.name }; })
        .concat([{ type: 'tv', id: 'ctv-ara', name: 'Canlı TV', extra: [{ name: 'search', isRequired: true }] }])
    },
    catalog: catalog, meta: meta, stream: streams
  });
})(App);
