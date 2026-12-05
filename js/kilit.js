/* Giriş şifresi (hafif kilit). Şifrenin kendisi burada yoktur; yalnızca PBKDF2-SHA256 özeti durur.
   Bir kez doğru girilen cihaz şifreyi hatırlar. Şifre değişince tüm cihazlar yeniden sorar.
   Ayar: sifre-belirle.ps1 ile yapılır. hash boşsa kilit kapalıdır.
   Not: Statik sitede bu, sıradan ziyaretçiyi durduran bir kapıdır; gerçek bir sunucu kimlik doğrulaması değildir. */
window.PERDE_KILIT = { salt: 'c5fe3150d5c015745f9d462bd6177e93', hash: '6e85381704490ad863e8dde6be5c42b251fda477953e37c8f2e2498b88d404e6', iter: 150000 };

(function () {
  'use strict';
  var K = window.PERDE_KILIT, STORE = 'perde.kilit';
  if (!K.hash) return;
  if (localStorage.getItem(STORE) === K.hash) return;
  if (!window.crypto || !crypto.subtle || !window.TextEncoder) return; // çok eski tarayıcı: kilitlenemez

  function hex(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
    return s;
  }
  function unhex(h) {
    var a = new Uint8Array(h.length / 2);
    for (var i = 0; i < a.length; i++) a[i] = parseInt(h.substr(i * 2, 2), 16);
    return a;
  }
  function derive(pw) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']).then(function (key) {
      return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(K.salt), iterations: K.iter }, key, 256);
    }).then(hex);
  }

  var css = document.createElement('style');
  css.textContent = '#kilit{position:fixed;top:0;left:0;right:0;bottom:0;z-index:1000;background:#0d0f14;display:flex;align-items:center;justify-content:center;flex-direction:column;font-family:"LG Smart UI","Segoe UI",Roboto,Arial,sans-serif;color:#e8eaf0}' +
    '#kilit img{width:9rem;height:9rem;margin-bottom:2rem}#kilit h1{font-size:3rem;margin:0 0 2rem;color:#e5383b}' +
    '#kilit form{display:flex;align-items:center}#kilit input{font-size:1.8rem;padding:1rem 1.4rem;width:28rem;border-radius:.6rem;border:.2rem solid #343846;background:#1a1d25;color:#fff;margin-right:1rem}' +
    '#kilit input:focus{border-color:#fff;outline:none}#kilit button{font-size:1.6rem;padding:1rem 2rem;border-radius:.6rem;border:0;background:#e5383b;color:#fff;cursor:pointer}' +
    '#kilit button:focus{background:#fff;color:#e5383b;outline:none}#kilit p{color:#ffb4b4;font-size:1.4rem;min-height:2rem;margin-top:1.4rem}';
  document.head.appendChild(css);
  var box = document.createElement('div');
  box.id = 'kilit';
  box.innerHTML = '<img src="icon-512.png" alt=""><h1>Perde</h1><form id="kilitf"><input id="kilitp" type="password" placeholder="Şifre" autocomplete="current-password">' +
    '<button type="submit">Gir</button></form><p id="kilitm"></p>';
  document.body.appendChild(box);
  var inp = document.getElementById('kilitp'), msg = document.getElementById('kilitm');
  setTimeout(function () { inp.focus(); }, 300);

  // Kilit açıkken uygulamanın kumanda/klavye işlemesini durdur (yalnızca kilit kutusu çalışsın).
  function guard(e) {
    if (!document.getElementById('kilit')) return;
    if (e.target === inp && e.keyCode !== 38 && e.keyCode !== 40) { e.stopPropagation(); return; }
    var btn = box.querySelector('button');
    if (e.keyCode === 40 || e.keyCode === 39) { btn.focus(); }
    else if (e.keyCode === 38 || e.keyCode === 37) { inp.focus(); }
    else if (e.keyCode === 13 && document.activeElement === btn) { return; }
    e.stopPropagation(); e.preventDefault();
  }
  window.addEventListener('keydown', guard, true);
  ['click', 'mousemove', 'wheel'].forEach(function (t) {
    window.addEventListener(t, function (e) { if (document.getElementById('kilit') && !box.contains(e.target)) e.stopPropagation(); }, true);
  });

  document.getElementById('kilitf').onsubmit = function (e) {
    e.preventDefault();
    var pw = inp.value;
    if (!pw) return;
    msg.textContent = 'Kontrol ediliyor…';
    derive(pw).then(function (h) {
      if (h !== K.hash) { msg.textContent = 'Şifre yanlış'; inp.value = ''; inp.focus(); return; }
      localStorage.setItem(STORE, K.hash);
      window.removeEventListener('keydown', guard, true);
      box.parentNode.removeChild(box);
    }, function () { msg.textContent = 'Bu tarayıcı şifre kontrolünü desteklemiyor'; });
  };
})();
