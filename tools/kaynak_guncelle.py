"""Kaynak adreslerini otomatik günceller (GitHub Actions her gün çalıştırır).

Siteler alan adı değiştirdiğinde TurkSinema eklentileri güncellenir. Bu betik en güncel eklenti
dosyalarını indirir, içlerindeki adresi okur, adresin çalıştığını dener ve kaynaklar.json'a yazar.
Uygulama açılışta kaynaklar.json'u okur; böylece TV'ye yeniden kurulum gerekmez.
Yalnızca Python standart kütüphanesi kullanılır."""
import io, json, re, ssl, sys, time, urllib.request, zipfile

REPO = 'https://raw.githubusercontent.com/Wiojelt/TurkSinema/main/repo.json'
FILE = sys.argv[1] if len(sys.argv) > 1 else 'kaynaklar.json'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36'
ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE

# kaynak -> (eklenti adı, alan, eklentideki adresi bulan desen, adresin çalıştığını gösteren yol)
SOURCES = {
    'diziyou': ('DiziYou', 'base', rb'https://www\.diziyou\.[a-z]{2,10}', '/'),
    'konflix': ('Konflix', 'api', rb'https://flcxx\.[a-z0-9.-]+\.[a-z]{2,10}', '/api/media/recentscontent/test'),
    'powersinema': ('PowerSinema', 'list', rb'https://raw\.githubusercontent\.com/[!-~]*?power-sinema\.m3u', ''),
}

def get(url, timeout=40):
    r = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=timeout, context=ctx)
    return r, r.read()

def works(url):
    try:
        r, b = get(url, 25)
        return r.status < 400 and len(b) > 50, r.geturl()
    except Exception as e:
        print('   denenemedi:', url, str(e)[:80])
        return False, url

def plugin_urls():
    _, b = get(REPO)
    out = {}
    for pl in json.loads(b)['pluginLists']:
        _, b2 = get(pl)
        for p in json.loads(b2):
            out[p.get('internalName') or p.get('name')] = p['url']
    return out

def main():
    try:
        cur = json.load(open(FILE, encoding='utf-8'))
    except Exception:
        cur = {}
    new = json.loads(json.dumps(cur))
    plugins = plugin_urls()
    for key, (plugin, field, pat, probe) in SOURCES.items():
        old = (cur.get(key) or {}).get(field, '')
        cands = []
        if plugin in plugins:
            try:
                _, b = get(plugins[plugin], 90)
                z = zipfile.ZipFile(io.BytesIO(b))
                dex = b''.join(z.read(n) for n in z.namelist() if n.endswith('.dex'))
                cands = [m.decode() for m in dict.fromkeys(re.findall(pat, dex))]
            except Exception as e:
                print(key, 'eklenti okunamadı:', e)
        if old and old not in cands:
            cands.append(old)
        chosen = ''
        for c in cands:
            ok, final = works(c + probe)
            if ok:
                # Yönlendirme varsa (site taşınmışsa) son adresi al.
                if field == 'base':
                    m = re.match(r'https?://[^/]+', final)
                    chosen = m.group(0) if m else c
                else:
                    chosen = c
                break
        print(key, ':', old or '-', '->', chosen or '(çalışan adres yok, eski kalır)')
        if chosen:
            new.setdefault(key, {})[field] = chosen
    if new != cur:
        new['guncelleme'] = time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime())
        with open(FILE, 'w', encoding='utf-8') as f:
            json.dump(new, f, ensure_ascii=False, indent=2)
            f.write('\n')
        print('kaynaklar.json güncellendi')
    else:
        print('değişiklik yok')

main()
