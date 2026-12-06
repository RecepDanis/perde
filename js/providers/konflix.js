/* Konflix: film ve dizi (yerleşik kaynak, PC veya sunucu gerekmez).
   TurkSinema deposundaki Konflix eklentisinin kullandığı açık JSON API'si; CORS izni var.
   Videoların bir kısmı CORS izni vermeyen sunuculardadır: TV'de oynatıcı bunları kendi
   video çözücüsüyle (CORS gerekmez) dener; masaüstü tarayıcıda bazıları açılmayabilir. */
(function (A) {
  'use strict';
  var API = 'https://flcxx.diz2.site/api';
  var cache = {};

  function get(path, ttl) {
    var c = cache[path];
    if (c && Date.now() - c.t < (ttl || 10 * 60000)) return Promise.resolve(c.v);
    return A.sources().then(function (s) {
      if (s.konflix && s.konflix.api) API = s.konflix.api.replace(/\/+$/, '') + '/api';
      return A.getJSON(API + path, 25000);
    }).then(function (v) { cache[path] = { t: Date.now(), v: v }; return v; });
  }
  function img(p) { return p && p !== 'null' ? (/^https?:/.test(p) ? p : 'https://image.tmdb.org/t/p/w500' + p) : ''; }
  function card(x, forceType) {
    var series = forceType ? forceType === 'series' : (x.type === 'serie' || x.type === 'series' || (!x.title && x.name && x.first_air_date !== undefined));
    return { id: (series ? 'kfx:s:' : 'kfx:m:') + x.id, type: series ? 'series' : 'movie',
      name: x.title || x.name, poster: img(x.poster_path),
      releaseInfo: String(x.release_date || x.first_air_date || '').slice(0, 4) };
  }

  var CATS = [
    { id: 'kfx-pop-film', type: 'movie', name: 'Popüler Filmler', path: '/movies/byrating/test?page=1', key: 'data' },
    { id: 'kfx-yeni-film', type: 'movie', name: 'Son Eklenen Filmler', path: '/media/recentscontent/test', key: 'recents' },
    { id: 'kfx-pop-dizi', type: 'series', name: 'Popüler Diziler', path: '/series/byrating/test?page=1', key: 'data' },
    { id: 'kfx-yeni-dizi', type: 'series', name: 'Son Eklenen Diziler', path: '/series/recentscontent/test', key: 'recents' }
  ];

  var STATIC = { 'kfx-yeni-dizi': 'series/pd-kfx-yeni-dizi', 'kfx-pop-dizi': 'series/pd-kfx-pop-dizi', 'kfx-pop-film': 'movie/pd-kfx-pop-film' };
  function catalog(type, id, search) {
    if (id === 'kfx-ara-film' || id === 'kfx-ara-dizi') {
      if (!search) return Promise.resolve([]);
      return get('/search/' + encodeURIComponent(search) + '/test', 5 * 60000).then(function (r) {
        return (r.search || []).map(function (x) { return card(x); })
          .filter(function (m) { return m.type === (id === 'kfx-ara-film' ? 'movie' : 'series'); });
      });
    }
    var c = CATS.filter(function (c) { return c.id === id; })[0];
    if (!c) return Promise.resolve([]);
    var api = function () { return get(c.path).then(function (r) { return (r[c.key] || []).map(function (x) { return card(x, c.type); }); }); };
    // Konflix'in liste cevapları çok büyük (30 dizi = 1,2 MB) ve TV'de dakikalarca sürüyor.
    // GitHub'daki görev 6 saatte bir küçük bir kopyasını hazırlıyor (Stremio eklentisi); önce onu kullan.
    if (!STATIC[id]) return api();
    return A.getJSON('https://recepdanis.github.io/perde/stremio/catalog/' + STATIC[id] + '.json?t=' + Math.floor(Date.now() / 3600000), 10000)
      .then(function (r) {
        var l = ((r && r.metas) || []).map(function (m) {
          return { id: (m.perde_id || m.id).replace(/^pdkfxs/, 'kfx:s:').replace(/^pdkfxm/, 'kfx:m:'), type: c.type, name: m.name, poster: m.poster, releaseInfo: m.releaseInfo };
        });
        return l.length ? l : api();
      }, api);
  }

  function genres(d) { return (d.genres || []).map(function (g) { return g.name; }).filter(Boolean); }
  function meta(type, id) {
    var m = id.match(/^kfx:(m|s):(\d+)$/);
    if (!m) return Promise.reject(new Error('Geçersiz içerik'));
    if (m[1] === 'm') return get('/media/detail/' + m[2] + '/test').then(function (d) {
      return { id: id, type: 'movie', name: d.title || d.name, poster: img(d.poster_path), background: img(d.backdrop_path || d.poster_path),
        description: d.overview || '', releaseInfo: String(d.release_date || '').slice(0, 4), genres: genres(d),
        runtime: d.runtime ? d.runtime + ' dk' : '' };
    });
    return get('/series/show/' + m[2] + '/test').then(function (d) {
      var videos = [];
      (d.seasons || []).forEach(function (s) {
        (s.episodes || []).forEach(function (e) {
          if (!(e.videos || []).length) return;
          var n = e.episode_number;
          videos.push({ id: 'kfx:e:' + m[2] + ':' + s.season_number + ':' + n, season: s.season_number, episode: n,
            title: e.name && !/^\d+\. Sezon \d+\. Bölüm$/.test(e.name) ? e.name : n + '. Bölüm',
            thumbnail: img(e.still_path), released: e.air_date || '' });
        });
      });
      return { id: id, type: 'series', name: d.name || d.title, poster: img(d.poster_path), background: img(d.backdrop_path || d.poster_path),
        description: d.overview || '', releaseInfo: String(d.first_air_date || d.release_date || '').slice(0, 4), genres: genres(d), videos: videos };
    });
  }

  // Doğrudan oynatılabilir bağlantılar: .m3u8/.mp4 veya vixolity HLS adresleri. Gömülü oynatıcı sayfaları atlanır.
  function toStreams(list) {
    var out = [];
    (list || []).forEach(function (v) {
      var u = v.link || '';
      // Vidmody: TV oynatıcısı adresin '/' ile bitmesini istiyor (PowerSinema'daki biçim).
      u = u.replace(/(vixolity\.com\/vs\/tt\d+)$/i, '$1/');
      if (!/^https?:\/\//.test(u) || /youtube\.com|youtu\.be|ok\.ru|vidmoly|molystream|drive\.google/i.test(u)) return;
      var direct = /\.(m3u8|mp4)(\?|$)/i.test(u) || /vixolity\.com\/vs\//i.test(u) || /\/proxy(-new)?\.php\//i.test(u) || /\/play\.m3u8/i.test(u);
      if (!direct) return;
      var lang = v.lang ? ' · ' + v.lang : '';
      out.push({ name: 'Konflix\n' + (v.server || 'Video'), title: (v.server || '') + lang, url: u,
        behaviorHints: /vixolity/i.test(u) ? { videoMime: 'application/x-mpegURL' } : undefined, subtitles: [] });
    });
    return out;
  }
  function streams(type, id) {
    var m = id.match(/^kfx:m:(\d+)$/);
    if (m) return get('/media/detail/' + m[1] + '/test').then(function (d) { return toStreams(d.videos); });
    m = id.match(/^kfx:e:(\d+):(\d+):(\d+)$/);
    if (!m) return Promise.resolve([]);
    return get('/series/show/' + m[1] + '/test').then(function (d) {
      var vids = [];
      (d.seasons || []).forEach(function (s) {
        if (String(s.season_number) !== m[2]) return;
        (s.episodes || []).forEach(function (e) { if (String(e.episode_number) === m[3]) vids = vids.concat(e.videos || []); });
      });
      return toStreams(vids);
    });
  }

  A.registerLocal({
    url: 'yerlesik:konflix',
    manifest: {
      id: 'tr.perde.konflix', name: 'Konflix', version: '1.0.0',
      resources: ['catalog', 'meta', 'stream'], types: ['movie', 'series'], idPrefixes: ['kfx:'],
      catalogs: CATS.map(function (c) { return { type: c.type, id: c.id, name: c.name }; }).concat([
        { type: 'movie', id: 'kfx-ara-film', name: 'Konflix Film', extra: [{ name: 'search', isRequired: true }] },
        { type: 'series', id: 'kfx-ara-dizi', name: 'Konflix Dizi', extra: [{ name: 'search', isRequired: true }] }])
    },
    catalog: catalog, meta: meta, stream: streams
  });
})(App);
