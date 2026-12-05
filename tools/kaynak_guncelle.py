"""Kaynak adreslerini otomatik günceller (GitHub Actions her gün çalıştırır).

Siteler alan adı değiştirdiğinde TurkSinema eklentileri güncellenir. Bu betik en güncel eklenti
dosyalarını indirir, içlerindeki adresi okur, adresin çalıştığını dener ve kaynaklar.json'a yazar.
Uygulama açılışta kaynaklar.json'u okur; böylece TV'ye yeniden kurulum gerekmez.
Yalnızca Python standart kütüphanesi kullanılır."""
import io, json, re, ssl, sys, time, urllib.error, urllib.request, zipfile

REPO = 'https://raw.githubusercontent.com/Wiojelt/TurkSinema/main/repo.json'
FILE = sys.argv[1] if len(sys.argv) > 1 else 'kaynaklar.json'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36'
ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
vctx = ssl.create_default_context()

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

CTV_LISTS = ['https://iptv-org.github.io/iptv/countries/tr.m3u', 'https://iptv-org.github.io/iptv/languages/tur.m3u']

def channel_dead(url):
    # Sayfa https olduğundan tarayıcı http yayınları https'e çevirir; aynısını dene.
    u = re.sub(r'^http:', 'https:', url)
    try:
        # Sertifika denetimi açık: TV de geçersiz sertifikalı yayını açmaz.
        r = urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': UA}), timeout=15, context=vctx)
        r.read(512)
        return False
    except urllib.error.HTTPError as e:
        return e.code in (404, 410)
    except Exception:
        return True

def dead_channels(lists):
    from concurrent.futures import ThreadPoolExecutor
    urls = []
    for l in lists:
        _, b = get(l)
        for line in b.decode('utf-8', 'replace').splitlines():
            line = line.strip()
            if re.match(r'https?://', line) and line not in urls:
                urls.append(line)
    with ThreadPoolExecutor(24) as ex:
        res = list(ex.map(channel_dead, urls))
    # İkinci deneme: geçici aksaklıkları ayıkla.
    first = [u for u, d in zip(urls, res) if d]
    with ThreadPoolExecutor(24) as ex:
        res2 = list(ex.map(channel_dead, first))
    return sorted(u for u, d in zip(first, res2) if d)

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
    # Canlı TV: kapalı kanalları bul. Sunucu yurt dışında olduğundan yalnızca kesin kapalılar
    # (alan adı yok, bağlantı yok, zaman aşımı, 404/410) işaretlenir; 403 gibi ülke engelleri işaretlenmez.
    try:
        olu = dead_channels((cur.get('canlitv') or {}).get('lists') or CTV_LISTS)
        print('canlitv kapalı kanal:', len(olu))
        if olu != (cur.get('canlitv') or {}).get('olu'):
            new.setdefault('canlitv', {})['olu'] = olu
    except Exception as e:
        print('canlitv denetlenemedi:', e)
    if new != cur:
        new['guncelleme'] = time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime())
        with open(FILE, 'w', encoding='utf-8') as f:
            json.dump(new, f, ensure_ascii=False, indent=2)
            f.write('\n')
        print('kaynaklar.json güncellendi')
    else:
        print('değişiklik yok')

main()
