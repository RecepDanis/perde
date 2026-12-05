/* PC Motoru (TurkSinema cs3 motoru) bağlantısı: otomatik bulma, depo/eklenti yönetimi ve Ayarlar ekranı. */
(function (A) {
  'use strict';
  var esc = A.esc, act = A.act;
  var MOTOR_PORT = 8096, MOTOR_ID = 'TurkSinemaCs3Motor';
  A.KNOWN_REPOS = [
    { name: 'TurkSinema', url: 'https://raw.githubusercontent.com/Wiojelt/TurkSinema/main/repo.json' },
    { name: 'TurkSpor', url: 'https://raw.githubusercontent.com/Wiojelt/TurkSpor/main/repo.json' },
    { name: 'Ripplay', url: 'https://raw.githubusercontent.com/Ripplay/cloudstream-repo/main/repo.json' }
  ];
  A.motorStatus = null;

  // Paketle gelen hazır motor adresi (js/preset.js); kullanıcı henüz motor seçmediyse uygulanır.
  if (!A.cfg.motor && window.TS_PRESET && window.TS_PRESET.motor) { A.cfg.motor = window.TS_PRESET.motor; A.save(); }

  // Eski sürümden (CNCVerse Bridge) kalan adresi temizle.
  if (A.cfg.bridgeUrl) {
    var bi = A.cfg.addons.indexOf(A.cfg.bridgeUrl); if (bi >= 0) A.cfg.addons.splice(bi, 1);
    A.cfg.bridgeUrl = ''; if (/:8095$/.test(A.cfg.motor || '')) A.cfg.motor = ''; A.save();
  }

  // ---------- motor API ----------
  A.motorApi = function (path, timeout) {
    if (!A.cfg.motor) return Promise.reject(new Error('PC motoruna bağlı değil'));
    return A.getJSON(A.cfg.motor + path, timeout || 10000, true).then(function (j) {
      if (j && j.error) throw new Error(j.error);
      return j;
    });
  };
  // Motor bilgisini uygular: proxy adresi ve motorun eklenti (addon) adresi otomatik ayarlanır.
  function applyStatus(st) {
    A.motorStatus = st;
    A.cfg.proxy = st.proxy;
    var old = A.cfg.motorAddon;
    if (old && old !== st.addon) { var i = A.cfg.addons.indexOf(old); if (i >= 0) A.cfg.addons.splice(i, 1); }
    A.cfg.motorAddon = st.addon;
    if (A.cfg.addons.indexOf(st.addon) < 0) A.cfg.addons.unshift(st.addon);
    A.save();
  }
  A.refreshMotor = function () {
    return A.motorApi('/api/status', 6000).then(function (st) { applyStatus(st); return st; },
      function (e) { A.motorStatus = null; throw e; });
  };
  function probe(base, timeout) {
    return A.getJSON(base + '/api/status', timeout, true).then(function (j) {
      if (!j || j.motor !== MOTOR_ID) throw new Error('motor değil');
      return { base: base, st: j };
    });
  }
  A.connectMotor = function (base) {
    base = (base || '').trim().replace(/\/+$/, '');
    // Yerel ağ: "192.168.1.20" · Bulut sunucu: "http://1.2.3.4:8096/k/anahtar" (https ise port eklenmez)
    var https = /^https:\/\//i.test(base);
    if (!/^https?:\/\//i.test(base)) base = 'http://' + base;
    var m = base.match(/^(https?:\/\/)([^\/]+)(.*)$/);
    if (m && !https && !/:\d+$/.test(m[2])) base = m[1] + m[2] + ':' + MOTOR_PORT + m[3];
    return probe(base, 5000).then(function (r) { A.cfg.motor = r.base; applyStatus(r.st); return r.st; });
  };

  // TV'nin IP adresi (webOS luna servisi); bulunamazsa null.
  function tvIp() {
    return new Promise(function (res) {
      if (typeof window.PalmServiceBridge === 'undefined') return res(null);
      try {
        var b = new window.PalmServiceBridge(), done = false;
        b.onservicecallback = function (msg) {
          done = true;
          try { var j = JSON.parse(msg); res((j.wifi && j.wifi.ipAddress) || (j.wired && j.wired.ipAddress) || null); } catch (e) { res(null); }
        };
        b.call('luna://com.palm.connectionmanager/getstatus', '{}');
        setTimeout(function () { if (!done) res(null); }, 2000);
      } catch (e) { res(null); }
    });
  }
  // Yerel ağda motoru arar. onProgress(metin) ile ilerleme bildirir.
  A.discoverMotor = function (onProgress) {
    var first = [];
    if (A.cfg.motor) first.push(A.cfg.motor);
    if (/^https?:$/.test(location.protocol) && location.hostname) first.push('http://' + location.hostname + ':' + MOTOR_PORT);
    first.push('http://127.0.0.1:' + MOTOR_PORT);
    function tryList(list, conc, timeout) {
      return new Promise(function (res) {
        var i = 0, active = 0, found = null;
        function next() {
          if (found) return;
          if (i >= list.length && !active) return res(null);
          while (active < conc && i < list.length) {
            var base = list[i++]; active++;
            probe(base, timeout).then(function (r) { if (!found) { found = r; res(r); } },
              function () {}).then(function () { active--; next(); });
          }
        }
        next();
      });
    }
    return tryList(first, 3, 2500).then(function (r) {
      if (r) return r;
      return tvIp().then(function (ip) {
        var subnets = ip ? [ip.replace(/\.\d+$/, '')] : ['192.168.1', '192.168.0', '192.168.2', '10.0.0', '192.168.100', '192.168.43', '10.0.1'];
        var k = 0;
        function scanNext() {
          if (k >= subnets.length) return Promise.resolve(null);
          var sn = subnets[k++], list = [];
          for (var h = 1; h < 255; h++) list.push('http://' + sn + '.' + h + ':' + MOTOR_PORT);
          if (onProgress) onProgress(sn + '.x ağı taranıyor…');
          return tryList(list, 48, 1500).then(function (r2) { return r2 || scanNext(); });
        }
        return scanNext();
      });
    }).then(function (r) {
      if (!r) throw new Error('Motor bulunamadı');
      A.cfg.motor = r.base; applyStatus(r.st); return r.st;
    });
  };

  // Toplu kurulumu izler; bitince ya da zaman aşımında döner.
  A.watchJob = function (onMsg) {
    return new Promise(function (res) {
      function tick() {
        A.motorApi('/api/status', 8000).then(function (st) {
          applyStatus(st);
          var j = st.job;
          if (!j || j.finished) return res(j);
          onMsg('Eklentiler kuruluyor: ' + j.done + ' / ' + j.total + (j.current ? ' · ' + esc(j.current) : ''));
          setTimeout(tick, 1500);
        }, function () { setTimeout(tick, 3000); });
      }
      tick();
    });
  };
  // Depoyu motora ekler ve çalışan tüm eklentilerini kurar.
  A.addRepo = function (url, onMsg) {
    onMsg('Depo okunuyor…');
    return A.motorApi('/api/repo/add?install=all&url=' + encodeURIComponent(url), 90000).then(function (r) {
      var head = '<b>' + esc(r.name) + '</b>: ' + r.plugins + ' eklenti. ';
      if (!r.job || !r.job.total) { onMsg(head + 'Kurulacak yeni eklenti yok.'); return r; }
      return A.watchJob(function (t) { onMsg(head + t); }).then(function (j) {
        onMsg(head + 'Kurulum bitti: ' + (j ? (j.done - j.failed) + ' eklenti çalışıyor' + (j.failed ? ', ' + j.failed + ' tanesi yüklenemedi' : '') : '') +
          '. Ana Sayfa\'ya dönebilirsin.');
        return r;
      });
    });
  };

  function repoName(r) {
    var known = A.KNOWN_REPOS.filter(function (k) { return k.url === r.url.replace(/\/nuvio\.json$/, '/repo.json'); })[0];
    return known ? known.name : (r.name || r.url);
  }

  // ---------- Depo eklentileri ekranı (tek tek kur/kaldır) ----------
  A.repoPlugins = function (repo) {
    A.mount(A.nav('settings') + '<div class="vscroll list" id="main"><div class="page"><h2>' + esc(repoName(repo)) + ' eklentileri</h2>' +
      '<div class="formrow"><span class="f btn"' + act(A.back) + '>‹ Geri</span>&nbsp;<span class="f btn primary"' + act(function () {
        A.motorApi('/api/repo/installall?url=' + encodeURIComponent(repo.url), 30000).then(function () {
          A.watchJob(function (t) { A.$('pmsg').innerHTML = '<p class="help">' + t + '</p>'; }).then(function () { A.toast('Kurulum bitti'); draw(); });
        }, function (e) { A.toast(e.message); });
      }) + '>Hepsini kur</span></div><div id="pmsg"></div><div id="plist"><div class="loading">Yükleniyor…</div></div></div></div>');
    var tok = A.token;
    function draw() {
      A.motorApi('/api/repo/plugins?url=' + encodeURIComponent(repo.url), 60000).then(function (list) {
        if (tok !== A.token) return;
        var loaded = {};
        (A.motorStatus ? A.motorStatus.plugins : []).forEach(function (p) { loaded[p.internalName] = p; });
        list.sort(function (a, b) { return (b.installed - a.installed) || String(a.name).localeCompare(String(b.name)); });
        A.$('plist').innerHTML = list.map(function (p) {
          var l = loaded[p.internalName];
          var state = p.installed ? (l && l.error ? '<span class="err">Yüklenemedi: ' + esc(l.error) + '</span>' : 'Kurulu') : (p.status === 0 ? 'Depoda çalışmıyor olarak işaretli' : '');
          return '<div class="addon"><img src="' + esc(p.iconUrl || '') + '" onerror="this.style.visibility=\'hidden\'"><div class="ai"><div class="an">' + esc(p.name) +
            '</div><div class="ar">' + esc((p.tvTypes || []).join(', ')) + (state ? ' · ' + state : '') + '</div></div>' +
            '<span class="f btn' + (p.installed ? '' : ' primary') + '"' + act(function (el) {
              el.innerHTML = '…';
              var path = p.installed ? '/api/plugin/uninstall?name=' + encodeURIComponent(p.internalName)
                : '/api/plugin/install?repo=' + encodeURIComponent(repo.url) + '&name=' + encodeURIComponent(p.internalName);
              A.motorApi(path, 180000).then(function (r) {
                if (r.error) A.toast(p.name + ': ' + r.error, 5000); else A.toast(p.name + (p.installed ? ' kaldırıldı' : ' kuruldu'));
                return A.refreshMotor();
              }).then(draw, function (e) { A.toast(e.message); draw(); });
            }) + '>' + (p.installed ? 'Kaldır' : 'Kur') + '</span></div>';
        }).join('');
        if (!A.focused || !document.body.contains(A.focused)) A.focusFirst('#plist .f');
      }, function (e) { if (tok === A.token) A.$('plist').innerHTML = '<p class="help err">' + esc(e.message) + '</p>'; });
    }
    A.refreshMotor().then(draw, draw);
  };

  // ---------- Ayarlar ekranı ----------
  A.settings = function () {
    var html = A.nav('settings') + '<div class="vscroll list" id="main"><div class="page">' +
      '<h2>Depo veya eklenti ekle</h2>' +
      '<p class="help">CloudStream deposu (<b>repo.json</b>, ör. TurkSinema) ya da Stremio eklenti adresi (<b>manifest.json</b>) yapıştır.</p>' +
      '<div class="formrow"><input class="f inp" id="au" placeholder="https://raw.githubusercontent.com/…/repo.json">' +
      '<span class="f btn primary"' + act(add) + '>Ekle</span></div>' +
      '<div class="formrow">' + A.KNOWN_REPOS.map(function (r) {
        return '<span class="f btn"' + act(function () { addAny(r.url); }) + '>+ ' + esc(r.name) + '</span>&nbsp;';
      }).join('') + '</div><div id="addmsg"></div>' +
      '<h2>Yerleşik kaynaklar</h2><p class="help">TV’nin içinde çalışır; PC ya da sunucu gerekmez.</p><div id="llist"></div>' +
      '<h2>PC Motoru</h2><div id="motorbox"></div>' +
      '<h2>Depolar</h2><div id="rlist"></div>' +
      '<h2>Diğer eklentiler (Stremio)</h2><div id="alist"></div>' +
      '</div></div>';
    A.mount(html, '#au');
    var tok = A.token;
    A.$('au').onkeydown = function (e) { if (e.keyCode === 13) { e.stopPropagation(); e.preventDefault(); A.$('au').blur(); add(); } };

    function msg(h, err) { if (tok === A.token) A.$('addmsg').innerHTML = '<p class="help' + (err ? ' err' : '') + '">' + h + '</p>'; }
    function add() { addAny(A.$('au').value); }

    function addAny(raw) {
      var u = A.normalizeUrl(raw);
      if (!u) return A.toast('Adres boş');
      msg('Kontrol ediliyor…');
      A.getJSON(u, 15000, true).then(function (j) {
        if (j && j.pluginLists) return addRepoFlow(u);
        if (!j || !j.id || !j.resources) return msg('Bu adres ne bir CloudStream deposu ne de bir eklenti manifesti.', true);
        if (A.cfg.addons.indexOf(u) >= 0) return msg('Bu eklenti zaten ekli.');
        A.cfg.addons.push(u); A.save(); A.$('au').value = '';
        msg('Eklendi: ' + esc(j.name || u)); drawAddons();
      }, function (e) { msg('Adrese ulaşılamadı: ' + esc(e.message), true); });
    }
    function addRepoFlow(u) {
      function go() {
        A.addRepo(u, msg).then(function () { if (tok === A.token) A.$('au').value = ''; reload(); },
          function (e) { msg('Eklenemedi: ' + esc(e.message), true); });
      }
      if (A.motorStatus) return go();
      msg('CloudStream depoları PC motorunda çalışır. Motor aranıyor…');
      A.discoverMotor(function (p) { msg('Motor aranıyor: ' + esc(p)); }).then(function () { drawMotor(); go(); }, function () {
        msg('PC motoru bulunamadı. PC\'de <b>Perde Motoru</b>nu başlat (motor-baslat.cmd), sonra tekrar dene ' +
          'veya aşağıya motor adresini elle yaz.', true);
        drawMotor();
      });
    }

    function drawMotor() {
      if (tok !== A.token) return;
      var st = A.motorStatus, h;
      if (st) {
        var n = st.plugins.length, bad = st.plugins.filter(function (p) { return p.error; }).length;
        var j = st.job && !st.job.finished ? ' · kurulum sürüyor ' + st.job.done + '/' + st.job.total : '';
        h = '<div class="addon"><div class="ai"><div class="an">Bağlı: ' + esc(A.cfg.motor) + '</div>' +
          '<div class="ar">' + (n - bad) + ' eklenti çalışıyor' + (bad ? ', ' + bad + ' tanesi yüklenemedi' : '') + j + '</div></div>' +
          '<span class="f btn"' + act(function () { A.refreshMotor().then(refreshAll, function (e) { A.toast(e.message); drawMotor(); }); }) + '>Yenile</span>' +
          '<span class="f btn"' + act(function () {
            var s = ((st.settings.sectionsPerProvider || 0) + 1) % 4;
            A.motorApi('/api/settings?sections=' + s).then(function () { return A.refreshMotor(); }).then(drawMotor);
          }) + '>Ana sayfada eklenti başına ' + st.settings.sectionsPerProvider + ' satır</span>' +
          '<span class="f btn"' + act(function () {
            var i = A.cfg.addons.indexOf(A.cfg.motorAddon); if (i >= 0) A.cfg.addons.splice(i, 1);
            A.cfg.motor = ''; A.cfg.motorAddon = ''; A.motorStatus = null; A.save(); drawMotor(); drawRepos();
          }) + '>Bağlantıyı kes</span></div>';
      } else {
        h = '<p class="help">PC motoru CloudStream eklentilerini çalıştırır ve videoları TV\'ye aktarır.</p>' +
          '<div class="formrow"><span class="f btn primary"' + act(discover) + '>Ağda bul</span>&nbsp;' +
          '<input class="f inp" id="mu" style="width:50rem" placeholder="192.168.1.20 veya http://sunucu:8096/k/anahtar" value="' + esc((A.cfg.motor || '').replace(/^http:\/\//, '').replace(/:8096$/, '')) + '">' +
          '<span class="f btn"' + act(manual) + '>Bağlan</span></div><div id="mmsg"></div>';
      }
      A.$('motorbox').innerHTML = h;
      var mu = A.$('mu'); if (mu) mu.onkeydown = function (e) { if (e.keyCode === 13) { e.stopPropagation(); e.preventDefault(); mu.blur(); manual(); } };
    }
    function mmsg(t, err) { var m = A.$('mmsg'); if (m) m.innerHTML = '<p class="help' + (err ? ' err' : '') + '">' + t + '</p>'; }
    function discover() {
      mmsg('Aranıyor…');
      A.discoverMotor(function (p) { mmsg(esc(p)); }).then(function () { A.toast('Motor bulundu'); refreshAll(); },
        function () { mmsg('Bulunamadı. Motor PC\'de açık mı? Güvenlik duvarı 8096 portuna izin veriyor mu? Adresi elle yazmayı dene.', true); });
    }
    function manual() {
      var v = A.$('mu').value; if (!v.trim()) return;
      mmsg('Bağlanılıyor…');
      A.connectMotor(v).then(function () { A.toast('Motora bağlanıldı'); refreshAll(); },
        function (e) { mmsg('Bağlanılamadı: ' + esc(e.message), true); });
    }

    function drawRepos() {
      if (tok !== A.token) return;
      var el = A.$('rlist'), st = A.motorStatus;
      if (!st) { el.innerHTML = '<div class="empty" style="padding:0">Depoları görmek için PC motoruna bağlan.</div>'; return; }
      if (!st.repos.length) { el.innerHTML = '<div class="empty" style="padding:0">Henüz depo yok. Yukarıdan ekle.</div>'; return; }
      el.innerHTML = st.repos.map(function (r) {
        return '<div class="addon"><div class="ai"><div class="an">' + esc(repoName(r)) + '</div>' +
          '<div class="au">' + esc(r.url) + '</div><div class="ar">' + r.installed + ' / ' + r.plugins + ' eklenti kurulu</div></div>' +
          '<span class="f btn"' + act(function () { A.go(function () { A.repoPlugins(r); }); }) + '>Eklentiler</span>' +
          '<span class="f btn"' + act(function () {
            A.toast('Kaldırılıyor…');
            A.motorApi('/api/repo/remove?url=' + encodeURIComponent(r.url), 30000).then(function (x) {
              A.toast(x.removed + ' eklenti kaldırıldı'); reload();
            }, function (e) { A.toast(e.message); });
          }) + '>Kaldır</span></div>';
      }).join('');
    }

    function drawAddons() {
      if (tok !== A.token) return;
      var el = A.$('alist');
      var others = A.cfg.addons.filter(function (u) { return u !== A.cfg.motorAddon; });
      if (!others.length) { el.innerHTML = '<div class="empty" style="padding:0">Yok. Stremio eklenti adresi (manifest.json) de eklenebilir.</div>'; return; }
      el.innerHTML = others.map(function (u) {
        return '<div class="addon"><div class="ai"><div class="au">' + esc(u) + '</div></div><span class="f btn"' + act(function () {
          var i = A.cfg.addons.indexOf(u); if (i >= 0) A.cfg.addons.splice(i, 1); A.save(); A.toast('Kaldırıldı'); drawAddons();
        }) + '>Kaldır</span></div>';
      }).join('');
    }
    function drawLocal() {
      if (tok !== A.token) return;
      var off = A.cfg.disabledLocal || (A.cfg.disabledLocal = []);
      A.$('llist').innerHTML = A.localAddons.map(function (p) {
        var on = off.indexOf(p.url) < 0;
        return '<div class="addon"><div class="ai"><div class="an">' + esc(p.manifest.name) + '</div><div class="ar">' +
          (on ? 'Açık' : 'Kapalı') + ' · ' + p.manifest.catalogs.length + ' katalog, arama</div></div>' +
          '<span class="f btn' + (on ? '' : ' primary') + '"' + act(function () {
            var i = off.indexOf(p.url); if (i >= 0) off.splice(i, 1); else off.push(p.url);
            A.save(); A.addons = []; drawLocal();
          }) + '>' + (on ? 'Kapat' : 'Aç') + '</span></div>';
      }).join('');
    }
    function refreshAll() { drawLocal(); drawMotor(); drawRepos(); drawAddons(); }
    function reload() { A.refreshMotor().then(refreshAll, refreshAll); }

    refreshAll();
    if (A.cfg.motor) A.refreshMotor().then(refreshAll, function () { drawMotor(); drawRepos(); });
    else A.discoverMotor().then(refreshAll, function () {});
  };
})(App);
