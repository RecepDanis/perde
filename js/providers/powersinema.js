/* PowerSinema: film arşivi (yerleşik kaynak, PC veya sunucu gerekmez).
   Film listesi GitHub'daki herkese açık m3u dosyasından gelir (CORS izni var).
   Özet, arka plan ve IMDb puanı Stremio'nun Cinemeta servisinden alınır (anahtar gerekmez; özetler İngilizce).
   Videolar CORS izni vermeyen bir sunucuda: TV'de oynatıcı kendi video çözücüsünü kullanır. */
(function (A) {
  'use strict';
  var LIST = 'https://raw.githubusercontent.com/GitLatte/patr0n/site/lists/power-sinema.m3u';
  var CINEMETA = 'https://v3-cinemeta.strem.io/meta/movie/';
  var films = null, byId = {}, at = 0, loading = null;

  // Listedeki adlar farklı biçimlerde: "Ad (2024)(Tür-Tür--Oyuncu-Oyuncu)", "(🌟7.3)Türkçe Ad :Orijinal Ad(Tür) (2015)",
  // "Ad(2013)(...)", "Identity.Thief.2013", "Ad". Ad, yıl, IMDb ve türleri ayırır.
  function parse(full) {
    var s = full, rating = (s.match(/^\(\D*([\d.]+)\)/) || [])[1] || '';
    s = s.replace(/^\(\D*[\d.]+\)\s*/, '');
    var year = (s.match(/\((\d{4})\)/) || [])[1] || '', genres = [];
    s.replace(/\(([^()]*)\)/g, function (all, g) {
      if (/^\d{4}$/.test(g) || genres.length) return all;
      var head = g.split('--')[0].replace(/Bilim-Kurgu/g, 'Bilim Kurgu');
      if (head && (g.indexOf('--') >= 0 || !/\s/.test(head.replace(/Bilim Kurgu/g, '')))) genres = head.split('-').filter(Boolean);
      return all;
    });
    var name = s.replace(/\([^()]*\)/g, ' ').replace(/--.*$/, '');
    if (name.indexOf(' :') > 0) name = name.split(' :')[0];
    if (!/\s/.test(name.trim()) && name.indexOf('.') > 0) name = name.replace(/\./g, ' ');
    var ty = name.match(/\s((?:19|20)\d\d)\s*$/);
    if (ty) { if (!year) year = ty[1]; name = name.slice(0, ty.index); }
    return { name: name.replace(/\s+/g, ' ').trim() || full, year: year, rating: rating, genres: genres };
  }

  function load() {
    if (films && Date.now() - at < 60 * 60000) return Promise.resolve(films);
    if (loading) return loading;
    loading = A.sources().then(function (s) {
      if (s.powersinema && s.powersinema.list) LIST = s.powersinema.list;
    }).then(function () { return new Promise(function (res, rej) {
      var x = new XMLHttpRequest();
      x.open('GET', LIST, true); x.timeout = 40000;
      x.onload = function () {
        loading = null;
        if (x.status !== 200) return rej(new Error('PowerSinema listesi alınamadı'));
        var out = [], ids = {}, cur = null;
        x.responseText.split(/\r?\n/).forEach(function (l) {
          if (l.indexOf('#EXTINF') === 0) {
            var full = l.replace(/^.*?",/, '').replace(/^#EXTINF[^,]*,/, '').trim();
            cur = parse(full);
            cur.text = norm(full);
            cur.poster = (l.match(/tvg-logo="([^"]*)"/) || [])[1] || '';
            cur.group = (l.match(/group-title="([^"]*)"/) || [])[1] || '';
          } else if (cur && /^https?:\/\//.test(l.trim())) {
            var u = l.trim(), tt = (u.match(/\/(tt\d+)/) || [])[1];
            cur.url = u; cur.id = 'ps:' + (tt || out.length); cur.tt = tt;
            var prev = ids[cur.id];
            if (prev) prev.groups.push(cur.group);
            else { cur.groups = [cur.group]; ids[cur.id] = cur; out.push(cur); }
            cur = null;
          }
        });
        films = out; byId = ids; at = Date.now(); res(out);
      };
      x.onerror = x.ontimeout = function () { loading = null; rej(new Error('PowerSinema listesine ulaşılamadı')); };
      x.send();
    }); });
    return loading;
  }
  function card(f) { return { id: f.id, type: 'movie', name: f.name, poster: f.poster, releaseInfo: f.year }; }

  // Ana sayfa satırları: m3u'daki kategori adlarına göre (adın bir kısmı yeterli).
  var CATS = [
    { id: 'ps-yeni', name: 'PowerSinema · Yeni Eklenenler', match: 'Yeni' },
    { id: 'ps-2026', name: 'PowerSinema · 2026 Filmleri', match: '2026' },
    { id: 'ps-yerli', name: 'PowerSinema · Yerli Filmler', match: 'YERLI' },
    { id: 'ps-imdb', name: 'PowerSinema · IMDb En İyiler', match: 'IMDb' },
    { id: 'ps-cocuk', name: 'PowerSinema · Animasyon & Çocuk', match: 'ANIMASYON' },
    { id: 'ps-korku', name: 'PowerSinema · Korku', match: 'KORKU' },
    { id: 'ps-belgesel', name: 'PowerSinema · Belgesel', match: 'BELGESEL' },
    { id: 'ps-kemal', name: 'PowerSinema · Kemal Sunal', match: 'KEMAL SUNAL' }
  ];
  function norm(s) { return (s || '').toLocaleLowerCase('tr').replace(/[ıi̇]/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c'); }

  function catalog(type, id, search) {
    return load().then(function (l) {
      if (id === 'ps-ara') {
        var q = norm(search);
        return q ? l.filter(function (f) { return f.text.indexOf(q) >= 0; }).slice(0, 60).map(card) : [];
      }
      var c = CATS.filter(function (c) { return c.id === id; })[0];
      if (!c) return [];
      return l.filter(function (f) { return f.groups.some(function (g) { return g.indexOf(c.match) >= 0; }); }).slice(0, 60).map(card);
    });
  }

  var metaCache = {};
  function cinemeta(tt) {
    if (!tt) return Promise.resolve({});
    if (metaCache[tt]) return Promise.resolve(metaCache[tt]);
    return A.getJSON(CINEMETA + tt + '.json', 15000).then(function (r) { return (metaCache[tt] = (r && r.meta) || {}); }, function () { return {}; });
  }
  function meta(type, id) {
    return load().then(function () {
      var f = byId[id];
      if (!f) throw new Error('Film bulunamadı');
      return cinemeta(f.tt).then(function (c) {
        return { id: id, type: 'movie', name: f.name, poster: f.poster || c.poster, background: c.background || f.poster,
          description: c.description || '', releaseInfo: f.year || c.releaseInfo, runtime: c.runtime || '',
          genres: f.genres.length ? f.genres : (c.genres || c.genre || []), imdbRating: c.imdbRating || f.rating };
      });
    });
  }
  function streams(type, id) {
    return load().then(function () {
      var f = byId[id];
      if (!f) return [];
      return [{ name: 'PowerSinema\nTürkçe / Orijinal', title: f.name + (f.year ? ' (' + f.year + ')' : ''), url: f.url,
        behaviorHints: { videoMime: 'application/x-mpegURL' }, subtitles: [] }];
    });
  }

  A.registerLocal({
    url: 'yerlesik:powersinema',
    manifest: {
      id: 'tr.perde.powersinema', name: 'PowerSinema', version: '1.0.0',
      resources: ['catalog', 'meta', 'stream'], types: ['movie'], idPrefixes: ['ps:'],
      catalogs: CATS.map(function (c) { return { type: 'movie', id: c.id, name: c.name }; })
        .concat([{ type: 'movie', id: 'ps-ara', name: 'PowerSinema', extra: [{ name: 'search', isRequired: true }] }])
    },
    catalog: catalog, meta: meta, stream: streams
  });
})(App);
