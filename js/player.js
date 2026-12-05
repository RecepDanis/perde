/* Oynatıcı (HTML5 video + hls.js) ve genel tuş yönetimi. */
(function (A) {
  'use strict';
  var video = A.$('video'), hls = null, osdT = null, open = false, cur = null, triedNative = false;

  function fmt(t) {
    if (!isFinite(t)) return '--:--';
    t = Math.floor(t); var h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function msg(text) { var m = A.$('player-msg'); if (!text) { m.className = 'hidden'; return; } m.innerHTML = text; m.className = ''; }
  function showOsd() {
    A.$('osd').className = ''; clearTimeout(osdT);
    osdT = setTimeout(function () { if (!video.paused) A.$('osd').className = 'fade'; }, 4000);
  }
  function headersOf(s) {
    var h = {};
    var bh = s.behaviorHints || {};
    var ph = bh.proxyHeaders && bh.proxyHeaders.request;
    if (ph) for (var k in ph) h[k] = ph[k];
    if (s.headers) for (var k2 in s.headers) h[k2] = s.headers[k2];
    return h;
  }
  // ---------- altyazılar ----------
  // VTT dosyası XHR ile alınıp blob adresine çevrilir: <track> farklı kaynaktan CORS ister.
  var subs = [], subIdx = -1;
  function clearTracks() {
    var tr = video.querySelectorAll('track');
    for (var i = 0; i < tr.length; i++) video.removeChild(tr[i]);
  }
  function showSub(i) {
    subIdx = i;
    for (var k = 0; k < video.textTracks.length; k++) video.textTracks[k].mode = 'disabled';
    var label = 'kapalı';
    if (i >= 0 && subs[i]) {
      label = subs[i].lang || ('Altyazı ' + (i + 1));
      if (subs[i].track) subs[i].track.track.mode = 'showing';
      else loadSub(subs[i], function () { if (subIdx === i) showSub(i); });
    }
    A.$('osd-cc').textContent = subs.length ? 'Altyazı: ' + label + ' (Kırmızı/CC tuşu)' : '';
  }
  function loadSub(s, done) {
    if (s.loading) return; s.loading = true;
    var x = new XMLHttpRequest();
    x.open('GET', s.url, true);
    x.onload = function () {
      if (x.status !== 200) return;
      var url = URL.createObjectURL(new Blob([x.responseText], { type: 'text/vtt' }));
      var t = document.createElement('track');
      t.kind = 'subtitles'; t.label = s.lang || 'Altyazı'; t.src = url;
      video.appendChild(t); s.track = t; t.track.mode = 'disabled';
      done();
    };
    x.send();
  }
  function setupSubs(list) {
    clearTracks();
    subs = (list || []).map(function (s) { return { url: s.url, lang: s.lang }; });
    var pick = -1;
    for (var i = 0; i < subs.length; i++) if (/^(tr|tur)|türk|turk/i.test(subs[i].lang || '')) { pick = i; break; }
    showSub(pick);
  }
  function cycleSub() {
    if (!subs.length) return A.toast('Bu kaynakta altyazı yok');
    var n = subIdx + 1; if (n >= subs.length) n = -1;
    showSub(n); A.toast(A.$('osd-cc').textContent); showOsd();
  }

  function destroy() {
    if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
    video.removeAttribute('src'); try { video.load(); } catch (e) {}
  }

  function start(useNative) {
    destroy();
    var s = cur.stream, h = headersOf(s), hasH = Object.keys(h).length > 0;
    var url = s.url;
    if (hasH && A.cfg.proxy) url = A.proxify(s.url, h);
    var isHls = /\.m3u8($|\?|#)/i.test(s.url) || /m3u8|hls/i.test((s.behaviorHints && s.behaviorHints.videoMime) || '') || /\/hls\//i.test(s.url);
    A.$('osd-sub').textContent = (cur.addon ? cur.addon.manifest.name + ' · ' : '') + (s.name || '').replace(/\n/g, ' ') +
      (hasH ? (A.cfg.proxy ? ' · proxy' : ' · ⚠ başlık gerekli, proxy yok') : '') + (isHls ? ' · HLS' : '');
    msg('Yükleniyor…');
    setupSubs(s.subtitles);
    if (isHls && !useNative && window.Hls && window.Hls.isSupported()) {
      hls = new window.Hls({ maxBufferLength: 30, enableWorker: true });
      hls.on(window.Hls.Events.ERROR, function (ev, d) {
        if (!d.fatal) return;
        if (d.type === window.Hls.ErrorTypes.MEDIA_ERROR) { hls.recoverMediaError(); return; }
        fail('HLS hatası: ' + (d.details || d.type));
      });
      hls.loadSource(url); hls.attachMedia(video);
    } else {
      video.src = url;
    }
    var p = video.play(); if (p && p.catch) p.catch(function () {});
  }
  function fail(text) {
    var s = cur.stream, hasH = Object.keys(headersOf(s)).length > 0;
    if (!triedNative && hls) { triedNative = true; return start(true); }
    msg('<b>Oynatılamadı</b><br>' + A.esc(text) +
      (hasH && !A.cfg.proxy ? '<br><br>Bu kaynak özel HTTP başlıkları istiyor. Ayarlar → PC Motoru bölümünden motora bağlan.' : '') +
      '<br><br>Geri tuşu ile başka kaynak seç.');
  }

  A.play = function (stream, title, addon) {
    cur = { stream: stream, title: title, addon: addon }; triedNative = false; open = true;
    A.$('player').className = ''; A.$('osd-title').textContent = title;
    showOsd(); start(false);
  };
  A.stop = function () { destroy(); open = false; msg(''); A.$('player').className = 'hidden'; };

  video.addEventListener('playing', function () { msg(''); showOsd(); });
  video.addEventListener('waiting', function () { msg('Arabelleğe alınıyor…'); });
  video.addEventListener('error', function () {
    var e = video.error; fail('Medya hatası' + (e ? ' (kod ' + e.code + ')' : ''));
  });
  video.addEventListener('timeupdate', function () {
    if (!video.paused && video.readyState >= 3 && A.$('player-msg').innerHTML.indexOf('…') > 0) msg('');
    var d = video.duration;
    A.$('osd-time').textContent = fmt(video.currentTime) + ' / ' + fmt(d);
    A.$('osd-pos').style.width = (isFinite(d) && d ? video.currentTime / d * 100 : 0) + '%';
    try { if (video.buffered.length && d) A.$('osd-buf').style.width = video.buffered.end(video.buffered.length - 1) / d * 100 + '%'; } catch (e) {}
  });
  A.$('osd-bar').addEventListener('click', function (e) {
    var r = this.getBoundingClientRect(); if (isFinite(video.duration)) video.currentTime = (e.clientX - r.left) / r.width * video.duration;
  });
  A.$('player').addEventListener('mousemove', showOsd);
  video.addEventListener('click', function () { toggle(); });

  function toggle() { if (video.paused) video.play(); else video.pause(); showOsd(); }
  function seek(d) { if (isFinite(video.duration)) video.currentTime = Math.max(0, Math.min(video.duration - 1, video.currentTime + d)); showOsd(); }

  // ---------- tuşlar ----------
  var K = A.KEY;
  document.addEventListener('keydown', function (e) {
    var k = e.keyCode, t = document.activeElement;
    if (open) {
      if (k === K.BACK || k === K.ESC || k === K.BKSP || k === K.STOP) { A.stop(); }
      else if (k === K.ENTER || k === K.PLAYPAUSE || k === 32) toggle();
      else if (k === K.PLAY) { video.play(); showOsd(); }
      else if (k === K.PAUSE) { video.pause(); showOsd(); }
      else if (k === K.LEFT || k === K.RW) seek(-10);
      else if (k === K.RIGHT || k === K.FF) seek(10);
      else if (k === K.UP) seek(60);
      else if (k === K.DOWN) seek(-60);
      else if (k === K.RED || k === K.SUBTITLE || k === 67) cycleSub();
      else return;
      e.preventDefault(); return;
    }
    if (t && t.tagName === 'INPUT') {
      if (k === K.UP || k === K.DOWN || k === K.BACK || k === K.ESC) { t.blur(); if (k === K.UP || k === K.DOWN) A.move(k === K.UP ? 'up' : 'down'); e.preventDefault(); }
      return; // Enter ve yazı girişi inputun kendisine kalır
    }
    if (k >= 37 && k <= 40) A.moved = true;
    if (k === K.LEFT) A.move('left');
    else if (k === K.RIGHT) A.move('right');
    else if (k === K.UP) A.move('up');
    else if (k === K.DOWN) A.move('down');
    else if (k === K.ENTER) A.activate(A.focused);
    else if (k === K.BACK || k === K.ESC || k === K.BKSP) {
      if (!A.back() && k === K.BACK && window.webOS && window.webOS.platformBack) window.webOS.platformBack();
    } else return;
    e.preventDefault();
  });
  // fare / Magic Remote
  var lastXY = '';
  document.addEventListener('mousemove', function (e) {
    var xy = e.screenX + ',' + e.screenY; if (xy === lastXY) return; lastXY = xy; // yalnızca gerçek hareket
    var el = e.target; while (el && el !== document && !(el.className && /(^|\s)f(\s|$)/.test(el.className))) el = el.parentNode;
    if (el && el !== document && el !== A.focused) A.focus(el);
  });
  document.addEventListener('click', function (e) {
    var el = e.target; while (el && el !== document && !(el.className && /(^|\s)f(\s|$)/.test(el.className))) el = el.parentNode;
    if (el && el !== document) { A.focus(el); A.activate(el); }
  });
  document.addEventListener('wheel', function (e) {
    var el = e.target; while (el && el !== document) {
      if (/\b(vscroll|episodes|list)\b/.test(el.className || '')) { el.scrollTop += e.deltaY; break; }
      el = el.parentNode;
    }
  });

  // Motor kayıtlıysa açılışta adresleri tazele (PC'nin IP'si değişmiş olabilir), sonra ana sayfa.
  if (A.cfg.motor) A.refreshMotor().then(function () {}, function () {});
  A.go(A.home);
})(App);
