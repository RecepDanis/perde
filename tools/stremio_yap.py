"""Perde için sunucusuz Stremio eklentisi üretir (GitHub Actions 6 saatte bir çalıştırır).

Stremio eklentisi sabit adreslerdeki JSON dosyalarından oluşur; bu betik onları stremio/ klasörüne yazar.
GitHub Pages bu klasörü sunar: https://recepdanis.github.io/perde/stremio/manifest.json
Uygulamanın kendisine dokunmaz. Kimlikler ':' içermez (Windows'ta dosya adı olamaz)."""
import json, os, re, ssl, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.environ.get('STREMIO_OUT') or os.path.join(ROOT, 'stremio')
SRC = json.load(open(os.path.join(ROOT, 'kaynaklar.json'), encoding='utf-8'))
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36'
ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
MAX_NEW_EPISODES = int(os.environ.get('MAX_NEW_EPISODES', '700'))  # DiziYou: bir çalışmada en çok bu kadar yeni bölüm


def fetch(url, timeout=30):
    r = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=timeout, context=ctx)
    return r.read().decode('utf-8', 'replace'), r.geturl()


def get_json(url, timeout=30):
    return json.loads(fetch(url, timeout)[0])


def write(path, obj):
    p = os.path.join(OUT, *path.split('/'))
    os.makedirs(os.path.dirname(p), exist_ok=True)
    data = json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
    try:
        if open(p, encoding='utf-8').read() == data:
            return
    except OSError:
        pass
    with open(p, 'w', encoding='utf-8', newline='\n') as f:
        f.write(data)


def exists(path):
    return os.path.exists(os.path.join(OUT, *path.split('/')))


def pmap(fn, items, n=8):
    with ThreadPoolExecutor(n) as ex:
        return list(ex.map(fn, items))


def safe(fn):
    def w(*a):
        try:
            return fn(*a)
        except Exception as e:
            print('  hata:', fn.__name__, a[:1], str(e)[:100])
            return None
    return w


CATALOGS = []          # manifest'e girecek kataloglar
TT_STREAMS = {}        # tt -> [stream]  (Stremio'nun kendi film sayfalarında da çıkar)
TT_EP = {}             # 'tt:sezon:bölüm' -> [stream]  (Stremio'nun kendi dizi sayfalarında ve aramasında çıkar)

# Ad + yıl -> IMDb numarası eşleşmeleri; bir kez bulunan tekrar aranmaz.
ESLESME_F = os.path.join(ROOT, 'tools', 'eslesme.json')
try:
    ESLESME = json.load(open(ESLESME_F, encoding='utf-8'))
except Exception:
    ESLESME = {}


def norm(s):
    return re.sub(r'[\W_]+', '', (s or '').lower())


def find_tt(type_, names, year):
    names = [n for n in dict.fromkeys(n.strip() for n in names if n and n.strip())]
    if not names:
        return ''
    key = '%s|%s|%s' % (type_, names[0], year or '')
    if key in ESLESME:
        return ESLESME[key]
    tt = ''
    for n in names:
        try:
            metas = get_json('https://v3-cinemeta.strem.io/catalog/%s/top/search=%s.json' % (type_, urllib.parse.quote(n)), 20).get('metas') or []
        except Exception:
            return ''  # ağ hatası: kaydetme, sonra yeniden dene
        for m in metas:
            if norm(m.get('name')) != norm(n):
                continue
            y = re.match(r'\d{4}', str(m.get('releaseInfo') or ''))
            if year and y and abs(int(y.group(0)) - int(year)) > 1:
                continue
            tt = m.get('imdb_id') or m.get('id') or ''
            if tt.startswith('tt'):
                break
            tt = ''
        if tt:
            break
    ESLESME[key] = tt
    return tt


def add_ep(tt, season, episode, streams):
    if tt and season is not None and episode is not None and streams:
        TT_EP.setdefault('%s:%s:%s' % (tt, season, episode), []).extend(streams)


def has_tt(type_, tt):
    if not tt:
        return False
    if type_ == 'movie':
        return tt in TT_STREAMS
    return any(k.startswith(tt + ':') for k in TT_EP)


def tt_ids(type_, metas):
    """IMDb ile eşleşen ve yayını olan öğelerde katalog kimliği tt olur: Stremio sayfayı kendi bilgisiyle açar,
    yüklü bütün eklentiler (CNCVerse vb.) kaynak verir. Perde'nin kendi kimliği perde_id'de kalır (web uygulaması okur)."""
    out = []
    for m in metas:
        m = dict(m)
        tt = m.pop('_tt', '')
        if has_tt(type_, tt):
            m['perde_id'], m['id'] = m['id'], tt
        out.append(m)
    return out


def catalog(type_, cid, name, metas):
    if not metas:
        print('  boş katalog atlandı:', cid)
        return
    metas = tt_ids(type_, metas)
    CATALOGS.append({'type': type_, 'id': cid, 'name': name})
    write('catalog/%s/%s.json' % (type_, cid), {'metas': metas})


def vix_stream(url, label):
    url = re.sub(r'(vixolity\.com/vs/tt\d+)$', r'\1/', url)
    # Vidmody sunucusu tarayıcıya izin vermiyor: Stremio kendi yayın sunucusundan geçirsin.
    return {'name': 'Perde', 'title': label, 'url': url, 'behaviorHints': {'notWebReady': True}}


# ---------------- PowerSinema ----------------
def ps_parse(full):
    s = full
    m = re.match(r'^\(\D*([\d.]+)\)', s)
    rating = m.group(1) if m else ''
    s = re.sub(r'^\(\D*[\d.]+\)\s*', '', s)
    m = re.search(r'\((\d{4})\)', s)
    year = m.group(1) if m else ''
    name = re.sub(r'\([^()]*\)', ' ', s)
    name = re.sub(r'--.*$', '', name)
    if ' :' in name:
        name = name.split(' :')[0]
    if not re.search(r'\s', name.strip()) and '.' in name:
        name = name.replace('.', ' ')
    m = re.search(r'\s((?:19|20)\d\d)\s*$', name)
    if m:
        year = year or m.group(1)
        name = name[:m.start()]
    return re.sub(r'\s+', ' ', name).strip() or full, year, rating


PS_CATS = [('ps-yeni', 'Yeni Eklenen Filmler', 'Yeni'), ('ps-yerli', 'Yerli Filmler', 'YERLI'),
           ('ps-2026', '2026 Filmleri', '2026'), ('ps-imdb', 'IMDb En İyiler', 'IMDb'),
           ('ps-cocuk', 'Animasyon & Çocuk', 'ANIMASYON'), ('ps-korku', 'Korku', 'KORKU'),
           ('ps-belgesel', 'Belgesel', 'BELGESEL'), ('ps-kemal', 'Kemal Sunal', 'KEMAL SUNAL')]


def powersinema():
    print('PowerSinema')
    text, _ = fetch((SRC.get('powersinema') or {}).get('list') or
                    'https://raw.githubusercontent.com/GitLatte/patr0n/site/lists/power-sinema.m3u', 90)
    films, by_tt, cur = [], {}, None
    for line in text.splitlines():
        if line.startswith('#EXTINF'):
            full = re.sub(r'^#EXTINF[^,]*,', '', re.sub(r'^.*?",', '', line)).strip()
            name, year, _ = ps_parse(full)
            logo = re.search(r'tvg-logo="([^"]*)"', line)
            group = re.search(r'group-title="([^"]*)"', line)
            cur = {'name': name, 'year': year, 'poster': logo.group(1) if logo else '', 'group': group.group(1) if group else ''}
        elif cur and re.match(r'https?://', line.strip()):
            u = line.strip()
            tt = re.search(r'/(tt\d+)', u)
            if tt:
                tt = tt.group(1)
                if tt in by_tt:
                    by_tt[tt]['groups'].append(cur['group'])
                else:
                    cur.update(url=u, tt=tt, groups=[cur['group']])
                    by_tt[tt] = cur
                    films.append(cur)
            cur = None
    print('  film:', len(films))
    for f in films:
        TT_STREAMS.setdefault(f['tt'], []).append(vix_stream(f['url'], 'PowerSinema · Vidmody\nTürkçe / Orijinal'))
    for cid, name, match in PS_CATS:
        sel = [f for f in films if any(match.lower() in g.lower() for g in f['groups'])][:100]
        catalog('movie', 'pd-' + cid, name, [{'id': f['tt'], 'type': 'movie', 'name': f['name'], 'poster': f['poster'],
                                              'releaseInfo': f['year']} for f in sel])


# ---------------- Konflix ----------------
def kfx_img(p):
    return '' if not p or p == 'null' else (p if p.startswith('http') else 'https://image.tmdb.org/t/p/w500' + p)


def kfx_streams(videos):
    out = []
    for v in videos or []:
        u = v.get('link') or ''
        if not re.match(r'https?://', u) or re.search(r'youtube\.com|youtu\.be|ok\.ru|vidmoly|molystream|drive\.google', u, re.I):
            continue
        label = 'Konflix · ' + (v.get('server') or 'Video') + (' · ' + v['lang'] if v.get('lang') else '')
        if re.search(r'vixolity\.com/vs/', u, re.I):
            out.append(vix_stream(u, label))
        elif re.search(r'\.(m3u8|mp4)(\?|$)|/proxy(-new)?\.php/|/play\.m3u8', u, re.I):
            out.append({'name': 'Perde', 'title': label, 'url': u, 'behaviorHints': {'notWebReady': True}})
    return out


def konflix():
    print('Konflix')
    api = ((SRC.get('konflix') or {}).get('api') or 'https://flcxx.diz2.site').rstrip('/') + '/api'
    genres = lambda d: [g.get('name') for g in d.get('genres') or [] if g.get('name')]

    @safe
    def movie(x):
        d = get_json('%s/media/detail/%s/test' % (api, x['id']))
        st = kfx_streams(d.get('videos'))
        if not st:
            return None
        mid = 'pdkfxm%s' % x['id']
        write('meta/movie/%s.json' % mid, {'meta': {
            'id': mid, 'type': 'movie', 'name': d.get('title') or d.get('name'), 'poster': kfx_img(d.get('poster_path')),
            'background': kfx_img(d.get('backdrop_path') or d.get('poster_path')), 'description': d.get('overview') or '',
            'releaseInfo': str(d.get('release_date') or '')[:4], 'genres': genres(d),
            'runtime': '%s dk' % d['runtime'] if d.get('runtime') else ''}})
        write('stream/movie/%s.json' % mid, {'streams': st})
        tt = next((m.group(1) for m in (re.search(r'/vs/(tt\d+)', x['url']) for x in st) if m), '')
        if not tt:
            tt = d.get('imdb_external_id') if str(d.get('imdb_external_id') or '').startswith('tt') else                 find_tt('movie', [d.get('original_title'), d.get('title'), d.get('name')], str(d.get('release_date') or '')[:4])
        if tt:
            TT_STREAMS.setdefault(tt, []).extend(st)
        return {'id': mid, 'type': 'movie', 'name': x.get('title') or x.get('name'), 'poster': kfx_img(x.get('poster_path')),
                'releaseInfo': str(x.get('release_date') or '')[:4], '_tt': tt}

    @safe
    def series(x):
        d = get_json('%s/series/show/%s/test' % (api, x['id']))
        sid = 'pdkfxs%s' % x['id']
        tt = d.get('imdb_external_id') if str(d.get('imdb_external_id') or '').startswith('tt') else             find_tt('series', [d.get('original_name'), d.get('name')], str(d.get('first_air_date') or '')[:4])
        videos = []
        for s in d.get('seasons') or []:
            for e in s.get('episodes') or []:
                st = kfx_streams(e.get('videos'))
                if not st:
                    continue
                n, sn = e.get('episode_number'), s.get('season_number')
                vid = '%s-%s-%s' % (sid, sn, n)
                write('stream/series/%s.json' % vid, {'streams': st})
                add_ep(tt, sn, n, st)
                nm = e.get('name') or ''
                videos.append({'id': vid, 'season': sn, 'episode': n, 'thumbnail': kfx_img(e.get('still_path')),
                               'title': nm if nm and not re.match(r'^\d+\. Sezon \d+\. Bölüm$', nm) else '%s. Bölüm' % n,
                               'released': (e.get('air_date') or '2000-01-01') + 'T00:00:00.000Z'})
        if not videos:
            return None
        write('meta/series/%s.json' % sid, {'meta': {
            'id': sid, 'type': 'series', 'name': d.get('name') or d.get('title'), 'poster': kfx_img(d.get('poster_path')),
            'background': kfx_img(d.get('backdrop_path') or d.get('poster_path')), 'description': d.get('overview') or '',
            'releaseInfo': str(d.get('first_air_date') or d.get('release_date') or '')[:4], 'genres': genres(d), 'videos': videos}})
        return {'id': sid, 'type': 'series', 'name': x.get('name') or x.get('title'), 'poster': kfx_img(x.get('poster_path')),
                'releaseInfo': str(x.get('first_air_date') or '')[:4], '_tt': tt}

    for cid, name, path, key, fn, type_ in [
            ('kfx-pop-film', 'Konflix · Popüler Filmler', '/movies/byrating/test?page=1', 'data', movie, 'movie'),
            ('kfx-pop-dizi', 'Konflix · Popüler Diziler', '/series/byrating/test?page=1', 'data', series, 'series'),
            ('kfx-yeni-dizi', 'Konflix · Son Eklenen Diziler', '/series/recentscontent/test', 'recents', series, 'series')]:
        try:
            items = get_json(api + path).get(key) or []
        except Exception as e:
            print('  katalog alınamadı:', cid, e)
            continue
        catalog(type_, 'pd-' + cid, name, [m for m in pmap(fn, items[:60]) if m])


# ---------------- DiziYou ----------------
def diziyou():
    print('DiziYou')
    from bs4 import BeautifulSoup
    base = ((SRC.get('diziyou') or {}).get('base') or 'https://www.diziyou.love').rstrip('/')
    soup = lambda url: BeautifulSoup(fetch(url)[0], 'html.parser')
    abs_ = lambda u: '' if not u else u if u.startswith('http') else 'https:' + u if u.startswith('//') else base + ('' if u.startswith('/') else '/') + u
    slug = lambda u: re.sub(r'[^a-z0-9-]', '', urllib.parse.urlparse(u).path.strip('/').lower())
    txt = lambda el: re.sub(r'\s+', ' ', el.get_text()).strip() if el else ''
    home = soup(base + '/')
    sections = [('dzy-son-bolumler', 'DiziYou · Son Bölümler', 'div.dsmobil div.listepisodes', True),
                ('dzy-son-eklenen', 'DiziYou · Son Eklenen Diziler', 'div.dsmobil2 div#list-series-main', False),
                ('dzy-efsane', 'DiziYou · Efsane Diziler', 'div.incontent div#list-series-main', False)]
    lists, all_series = [], {}
    for cid, name, sel, ep in sections:
        items = []
        for el in home.select(sel):
            a = el.find('a')
            if not a:
                continue
            href = abs_(a.get('href'))
            if ep:
                href = re.sub(r'-\d+-sezon-\d+-bolum/?$', '/', href)
            img = el.select_one('div.cat-img-main img') or el.select_one('img.lazy') or el.find('img')
            nm = a.get('title') or txt(el.select_one('div.cat-title-main')) or (img.get('alt') if img else '')
            if nm and href not in [i[0] for i in items]:
                items.append((href, nm, abs_(img.get('data-src') or img.get('src')) if img else ''))
                all_series[href] = 1
        lists.append((cid, name, items))
    print('  dizi:', len(all_series))
    budget = [MAX_NEW_EPISODES]

    @safe
    def episode_streams(url):
        d = soup(url)
        fr = d.select_one('iframe#diziyouPlayer')
        item = re.search(r'/([^/]+)\.html', fr.get('src') or '') if fr else None
        if not item:
            return []
        item = item.group(1)
        storage = base.replace('www', 'storage')
        opts = [s.get('id') for s in d.select('span.diziyouOption')] or ['turkceAltyazili']
        subs = []
        if 'turkceAltyazili' in opts:
            subs.append({'id': 'tr', 'lang': 'tur', 'url': '%s/subtitles/%s/tr.vtt' % (storage, item)})
        if 'ingilizceAltyazili' in opts:
            subs.append({'id': 'en', 'lang': 'eng', 'url': '%s/subtitles/%s/en.vtt' % (storage, item)})
        out = []
        if 'turkceAltyazili' in opts or 'ingilizceAltyazili' in opts:
            out.append({'name': 'Perde', 'title': 'DiziYou · Orijinal dil' + ('\nAltyazı: ' + ', '.join(
                'Türkçe' if s['id'] == 'tr' else 'English' for s in subs) if subs else ''),
                'url': '%s/episodes/%s/play.m3u8' % (storage, item), 'subtitles': subs})
        if 'turkceDublaj' in opts:
            out.append({'name': 'Perde', 'title': 'DiziYou · Türkçe Dublaj', 'url': '%s/episodes/%s_tr/play.m3u8' % (storage, item)})
        return out

    @safe
    def series(url):
        d = soup(url)
        sid = 'pddzy-' + slug(url)
        desc = d.select_one('div.diziyou_desc')
        description = re.sub(r'\s+', ' ', ''.join(c for c in desc.contents if isinstance(c, str))).strip() if desc else ''
        img = d.select_one('div.category_image img')
        poster = abs_(img.get('src')) if img else ''
        eps = []
        for a in d.find_all('a'):
            if not a.select_one('div.bolumust'):
                continue
            head = txt(a.select_one('div.baslik'))
            se, ep = re.search(r'(\d+)\. Sezon', head), re.search(r'(\d+)\. Bölüm', head)
            nm = re.sub(r'^\(|\)$', '', txt(a.select_one('div.bolumismi')))
            e = int(ep.group(1)) if ep else len(eps) + 1
            eps.append((abs_(a.get('href')), int(se.group(1)) if se else 1, e,
                        nm if nm and not re.match(r'^\d+\. Bölüm$', nm) else '%s. Bölüm' % e))
        videos, todo = [], []
        for href, s, e, title in eps:
            vid = 'pddzye-' + slug(href)
            if not exists('stream/series/%s.json' % vid):
                todo.append((href, vid))
            videos.append({'id': vid, 'season': s, 'episode': e, 'title': title, 'released': '2000-01-01T00:00:00.000Z'})
        # En yeni bölümler önce (sayfada en üstte olanlar).
        todo = todo[:max(0, budget[0])]
        budget[0] -= len(todo)
        for (href, vid), st in zip(todo, pmap(lambda t: episode_streams(t[0]), todo, 6)):
            if st:
                write('stream/series/%s.json' % vid, {'streams': st})
        videos = [v for v in videos if exists('stream/series/%s.json' % v['id'])]
        year = ''
        for sp in d.select('span.dizimeta'):
            if 'Yapım Yılı' in txt(sp):
                m = re.search(r'\d{4}', str(sp.next_sibling or ''))
                year = m.group(0) if m else ''
        tt = find_tt('series', [txt(d.find('h1'))], year)
        for v in videos:
            try:
                st = json.load(open(os.path.join(OUT, 'stream', 'series', v['id'] + '.json'), encoding='utf-8'))['streams']
            except Exception:
                continue
            add_ep(tt, v['season'], v['episode'], st)
        if not videos:
            return None
        write('meta/series/%s.json' % sid, {'meta': {
            'id': sid, 'type': 'series', 'name': txt(d.find('h1')), 'poster': poster, 'background': poster,
            'releaseInfo': year, 'imdb_id': tt,
            'description': description, 'genres': [txt(g) for g in d.select('div.genres a')], 'videos': videos}})
        return sid, tt

    done = {}
    for url in all_series:   # sırayla: bölüm bütçesi önce son bölümler satırına harcanır
        done[url] = series(url)
    print('  kalan bölüm bütçesi:', budget[0])
    for cid, name, items in lists:
        catalog('series', 'pd-' + cid, name, [{'id': done[h][0], 'type': 'series', 'name': n, 'poster': p, '_tt': done[h][1]}
                                              for h, n, p in items if done.get(h)])


def diziyou_kayitli():
    """DiziYou sunucuyu engellediğinde (GitHub'dan 403): önceden üretilmiş dizi ve bölüm dosyalarından
    IMDb eşleşmesi yapılır; DiziYou'ya hiç gidilmez. Yeni bölümler yalnızca siteye erişilebilen yerde eklenir."""
    print('DiziYou (kayıtlı dosyalardan)')
    d = os.path.join(OUT, 'meta', 'series')
    n, tts = 0, {}
    for f in sorted(os.listdir(d)) if os.path.isdir(d) else []:
        if not f.startswith('pddzy-'):
            continue
        try:
            meta = json.load(open(os.path.join(d, f), encoding='utf-8'))['meta']
        except Exception:
            continue
        tt = meta.get('imdb_id') or find_tt('series', [meta.get('name')], meta.get('releaseInfo') or '')
        tts[meta.get('id')] = tt
        for v in meta.get('videos') or []:
            try:
                st = json.load(open(os.path.join(OUT, 'stream', 'series', v['id'] + '.json'), encoding='utf-8'))['streams']
            except Exception:
                continue
            add_ep(tt, v.get('season'), v.get('episode'), st)
        n += 1
    print('  dizi:', n)
    # Kataloglar (son bölümler vb.) manifest'te kalsın.
    for cid, name in [('dzy-son-bolumler', 'DiziYou · Son Bölümler'), ('dzy-son-eklenen', 'DiziYou · Son Eklenen Diziler'),
                      ('dzy-efsane', 'DiziYou · Efsane Diziler')]:
        p = os.path.join(OUT, 'catalog', 'series', 'pd-%s.json' % cid)
        try:
            metas = json.load(open(p, encoding='utf-8'))['metas']
        except Exception:
            continue
        base = [dict(m, id=m.get('perde_id') or m['id']) for m in metas]
        for m in base:
            m.pop('perde_id', None)
            m['_tt'] = tts.get(m['id'], '')
        catalog('series', 'pd-' + cid, name, base)


# ---------------- Canlı TV ----------------
CTV_GROUPS = {'General': 'Genel', 'News': 'Haber', 'Kids': 'Çocuk', 'Sports': 'Spor', 'Music': 'Müzik',
              'Documentary': 'Belgesel', 'Religious': 'Dini', 'Undefined': 'Diğer'}


def canlitv():
    print('Canlı TV')
    cfg = SRC.get('canlitv') or {}
    lists = cfg.get('lists') or ['https://iptv-org.github.io/iptv/countries/tr.m3u', 'https://iptv-org.github.io/iptv/languages/tur.m3u']
    dead, seen, chans = set(cfg.get('olu') or []), set(), []
    for li, url in enumerate(lists):
        cur = None
        for line in fetch(url)[0].splitlines():
            if line.startswith('#EXTINF'):
                name = re.sub(r'^#EXTINF[^,"]*(?:"[^"]*"[^,"]*)*,', '', line)
                name = re.sub(r'\s*\(\d+p\)', '', re.sub(r'\s*\[.*?\]\s*', ' ', name)).strip()
                logo = re.search(r'tvg-logo="([^"]*)"', line)
                g = re.search(r'group-title="([^"]*)"', line)
                cur = {'name': name, 'logo': logo.group(1) if logo else '', 'group': (g.group(1) if g else 'Undefined').split(';')[0], 'abroad': li > 0}
            elif cur and re.match(r'https?://', line.strip()):
                u = line.strip()
                if u not in seen and u not in dead:
                    seen.add(u)
                    h = 0
                    for ch in u:
                        h = (h * 31 + ord(ch)) & 0xffffffff
                    cur.update(url=u, id='pdctv' + format(h, 'x'))
                    chans.append(cur)
                cur = None
    print('  kanal:', len(chans))
    for c in chans:
        grp = CTV_GROUPS.get(c['group'], c['group'])
        write('meta/tv/%s.json' % c['id'], {'meta': {'id': c['id'], 'type': 'tv', 'name': c['name'], 'poster': c['logo'],
                                                     'posterShape': 'square', 'logo': c['logo'], 'description': 'Canlı yayın · ' + grp, 'genres': [grp]}})
        write('stream/tv/%s.json' % c['id'], {'streams': [{'name': 'Perde', 'title': 'Canlı TV · ' + c['name'], 'url': c['url']}]})
    card = lambda c: {'id': c['id'], 'type': 'tv', 'name': c['name'], 'poster': c['logo'], 'posterShape': 'square'}
    for g, name in [('General', 'Ulusal'), ('News', 'Haber'), ('Sports', 'Spor'), ('Kids', 'Çocuk'), ('Music', 'Müzik'),
                    ('Documentary', 'Belgesel'), ('Religious', 'Dini'), ('yurtdisi', 'Yurt Dışı (Türkçe)'), ('Undefined', 'Yerel ve Diğer')]:
        sel = [c for c in chans if c['abroad']] if g == 'yurtdisi' else [c for c in chans if c['group'] == g and not c['abroad']]
        catalog('tv', 'pd-ctv-' + g.lower(), 'Canlı TV · ' + name, [card(c) for c in sel])


def main():
    only = sys.argv[1:]  # ör. "python stremio_yap.py canlitv" yalnızca birini üretir (deneme için)
    for name, fn in [('powersinema', powersinema), ('konflix', konflix), ('diziyou', diziyou), ('canlitv', canlitv)]:
        if only and name not in only:
            continue
        try:
            fn()
        except Exception as e:
            print(name, 'üretilemedi:', e)
            if name == 'diziyou':
                diziyou_kayitli()
    print('tt yayın dosyası:', len(TT_STREAMS))
    print('tt bölüm dosyası:', len(TT_EP))
    for k, st in TT_EP.items():
        if os.name == 'nt':
            break  # Windows dosya adında ':' kabul etmez; bu dosyaları GitHub'daki görev (Linux) yazar
        write('stream/series/%s.json' % k, {'streams': list({x['url']: x for x in st}.values())})
    with open(ESLESME_F, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(ESLESME, f, ensure_ascii=False, indent=0, sort_keys=True)
    for tt, st in TT_STREAMS.items():
        uniq = list({s['url']: s for s in st}.values())
        write('stream/movie/%s.json' % tt, {'streams': uniq})
    old = {}
    try:
        old = json.load(open(os.path.join(OUT, 'manifest.json'), encoding='utf-8'))
    except Exception:
        pass
    if only and old.get('catalogs'):
        # Kısmi çalışmada öteki kaynakların kataloglarını koru.
        ids = {c['id'] for c in CATALOGS}
        CATALOGS.extend(c for c in old['catalogs'] if c['id'] not in ids)
    order = ['pd-dzy-son-bolumler', 'pd-ps-yerli', 'pd-ps-yeni', 'pd-kfx-yeni-dizi', 'pd-dzy-son-eklenen']
    CATALOGS.sort(key=lambda c: order.index(c['id']) if c['id'] in order else len(order))
    write('manifest.json', {
        'id': 'tr.perde.stremio', 'version': '1.0.0', 'name': 'Perde',
        'description': 'DiziYou, Konflix, PowerSinema ve Canlı TV. Liste 6 saatte bir güncellenir; arama yoktur.',
        'logo': 'https://recepdanis.github.io/perde/icon-512.png',
        'types': ['movie', 'series', 'tv'], 'catalogs': CATALOGS,
        'resources': ['catalog', {'name': 'meta', 'types': ['movie', 'series', 'tv'], 'idPrefixes': ['pd']},
                      {'name': 'stream', 'types': ['movie', 'series', 'tv'], 'idPrefixes': ['pd', 'tt']}],
        'idPrefixes': ['pd', 'tt'], 'behaviorHints': {'configurable': False}})
    print('bitti:', len(CATALOGS), 'katalog')


main()
