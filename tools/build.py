#!/usr/bin/env python3
"""Build spurlockcattle.com into _site/ from content.json + products.json.

Runs automatically on GitHub after every save (see .github/workflows/deploy.yml).
Pages: home, shop, one page per product, cattle list, one page per animal,
policies, 404, sitemap.xml, robots.txt. Every page gets SEO tags and
structured data so Google can show products, prices and the farm listing.
"""
import json, os, re, shutil, html, datetime
from urllib.parse import quote_plus

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, '_site')
SITE = 'https://spurlockcattle.com'
TODAY = datetime.date.today().isoformat()

C = json.load(open(os.path.join(ROOT, 'content.json'), encoding='utf-8'))
P = json.load(open(os.path.join(ROOT, 'products.json'), encoding='utf-8'))

def offered(p):
    """Copy of a product with only what's for sale: drops colors marked hidden
    or with every size set to N (not offered), and sizes that are N for every
    remaining color. Returns None if nothing is left to sell."""
    off = set(p.get('off', []))
    colors = [c for c in p['colors'] if not c.get('hidden') and any(f"{c['name']}|{s['name']}" not in off for s in p['sizes'])]
    sizes = [s for s in p['sizes'] if any(f"{c['name']}|{s['name']}" not in off for c in colors)]
    if not colors or not sizes: return None
    q = dict(p, colors=colors, sizes=sizes)
    keep = {f"{c['name']}|{s['name']}" for c in colors for s in sizes}
    q['off'] = sorted(k for k in off if k in keep)
    if not q['off']: q.pop('off')
    if p.get('stock'): q['stock'] = {k: v for k, v in p['stock'].items() if k in keep}
    return q

PRODUCTS = [q for q in (offered(p) for p in P['products'] if not p.get('hidden')) if q]
def is_off(p, c, s): return f"{c}|{s}" in p.get('off', [])
SHIP = P.get('shipping', {})
MAKE = (SHIP.get('makeDays') or '').strip()  # e.g. '7 to 10 business days'
MAKE_TXT = f'Custom made to order. Please allow {MAKE} for your order to be made before it ships.' if MAKE else ''
def make_range():
    n = [int(x) for x in re.findall(r'\d+', MAKE)][:2]
    return (n[0], n[-1]) if n else None

e = lambda s: html.escape(str(s if s is not None else ''), quote=True)
def rich(s):
    """Escape text, then turn [words](https://link) into links."""
    return re.sub(r'\[([^\]]+)\]\((https?://[^)\s]+)\)', r'<a href="\2">\1</a>', e(s))
def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', str(s).lower()).strip('-') or 'item'
def money(n): return f'${n:,.2f}'
def img(path): return path if path.startswith('http') else '/' + path.lstrip('/')
def absimg(path): return path if path.startswith('http') else SITE + '/' + path.lstrip('/')

COLOR_HEX = {
    'black': '#1d1d1d', 'jet black': '#111', 'white': '#f7f7f5', 'natural': '#efe7d6', 'granite': '#8d8f91', 'pepper': '#4b4b4d',
    'neon lemon': '#f4ef6b', 'paprika': '#b5453a', 'royal caribe': '#3c7fb3', 'sapphire': '#1f8fc4', 'chambray': '#9fb6cf',
    'neon pink': '#f272b6', 'brick': '#9c4a46', 'espresso': '#4a3a33', 'moss': '#6f7454', 'carolina blue': '#8cb8de',
    'royal': '#2c4ea0', 'ash': '#d9d9d6', 'cherry red': '#b8232f', 'irish green': '#2f9a57', 'yellow': '#f6d548',
    'awareness pink': '#f2a7c2', 'ice blue': '#c5dde9', 'cherry blossom': '#f6c6d0', 'pink': '#f4b9cb', 'light blue': '#b5d3ea',
    'heather': '#b4b4b4', 'turquoise': '#3cc1c6', 'charcoal': '#454545', 'duck brown': '#7a5c3a',
    'charcoal / white': 'linear-gradient(135deg,#454545 50%,#f7f7f5 50%)', 'chocolate chip / birch': 'linear-gradient(135deg,#5a4434 50%,#e5dccb 50%)',
    'cobalt blue / grey': 'linear-gradient(135deg,#2f53a3 50%,#a7a7a7 50%)', 'heather grey / black': 'linear-gradient(135deg,#a9a9a9 50%,#1d1d1d 50%)',
    'pale khaki / loden green': 'linear-gradient(135deg,#d5c7a1 50%,#4d5b3a 50%)',
}
def sw(name): return COLOR_HEX.get(name.lower(), '#ccc')

ICON = {
    'addr': '<svg viewBox="0 0 24 24"><path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/></svg>',
    'phone': '<svg viewBox="0 0 24 24"><path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z"/></svg>',
    'mail': '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>',
    'fb': '<svg viewBox="0 0 24 24"><path d="M14 8h3V4h-3a4 4 0 0 0-4 4v2H8v4h2v7h4v-7h3l1-4h-4V8z"/></svg>',
    'ig': '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="0.6"/></svg>',
}

CT = C['contact']
TEL = re.sub(r'[^0-9]', '', CT.get('phone', ''))
TEL = ('+1' + TEL) if len(TEL) == 10 else ('+' + TEL if TEL else '')
TRACK = C.get('tracking', {})
# Social pages from the admin Contact tab; each one shows only when its link is filled in.
SOCIAL = [(k, CT[k].strip(), name) for k, name in (('facebook', 'Facebook'), ('instagram', 'Instagram')) if (CT.get(k) or '').strip()]
NEWTAB = 'target="_blank" rel="noopener"'

# ---------- cattle slugs ----------
LISTINGS = [l for l in C['cattle']['listings'] if not l.get('hidden')]
seen = set()
for l in LISTINGS:
    s = slug(l['title']); n = 2
    while s in seen: s = f"{slug(l['title'])}-{n}"; n += 1
    seen.add(s); l['_slug'] = s

# ---------- layout ----------
def head(title, desc, path, image='images/brand/scc-sign.jpg', jsonld=(), og_type='website'):
    ld = ''.join(f'<script type="application/ld+json">{json.dumps(j, ensure_ascii=False)}</script>' for j in jsonld)
    ga = TRACK.get('ga4', '').strip(); px = TRACK.get('metaPixel', '').strip(); gv = TRACK.get('googleVerification', '').strip()
    tracking = ''
    if ga and re.fullmatch(r'G-[A-Z0-9]+', ga):
        tracking += f'<script async src="https://www.googletagmanager.com/gtag/js?id={ga}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){{dataLayer.push(arguments)}}gtag("js",new Date());gtag("config","{ga}");</script>'
    if px and re.fullmatch(r'[0-9]+', px):
        tracking += f'<script>!function(f,b,e,v,n,t,s){{if(f.fbq)return;n=f.fbq=function(){{n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)}};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version="2.0";n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}}(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");fbq("init","{px}");fbq("track","PageView");</script>'
    if gv and re.fullmatch(r'[A-Za-z0-9_\-]+', gv):
        tracking += f'<meta name="google-site-verification" content="{gv}">'
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(desc)}">
<link rel="canonical" href="{SITE}{path}">
<meta property="og:type" content="{og_type}"><meta property="og:site_name" content="Spurlock Cattle Co.">
<meta property="og:title" content="{e(title)}"><meta property="og:description" content="{e(desc)}">
<meta property="og:url" content="{SITE}{path}"><meta property="og:image" content="{e(absimg(image))}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/png" href="/favicon.png"><link rel="apple-touch-icon" href="/images/brand/apple-touch-icon.png">
<meta name="theme-color" content="#141210">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Source+Sans+3:wght@400;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/site.css">
{ld}{tracking}
</head>
<body>
'''

NAV = [('/cattle/', 'Cattle'), ('/#farm', 'Our Farm'), ('/#show', 'Show Ring'), ('/shop/', 'Shop'), ('/#contact', 'Contact')]
def header(active=''):
    bar = rich(C.get('announcement')) if C.get('announcement') else 'Family owned &amp; operated · Marysville, Ohio'
    nav = ''.join(f'<a href="{h}"{" aria-current=page" if h == active else ""}>{t}</a>' for h, t in NAV)
    return f'''<div class="topbar" data-edit="announcement" data-rich data-ph="Family owned &amp; operated · Marysville, Ohio">{bar}</div>
<header class="site-head"><div class="wrap">
 <a class="brand" href="/" aria-label="Spurlock Cattle Co. home"><img src="/images/brand/logo-badge-black.png" alt="Spurlock Cattle Co., Marysville, Ohio" width="1000" height="659"></a>
 <nav class="nav" aria-label="Main">{nav}</nav>
 <button class="cartbtn" data-open-cart aria-label="Open cart">Cart <b data-cart-count>0</b></button>
</div></header>
<main>
'''

def footer():
    cats = []
    for p in PRODUCTS:
        if p['category'] not in cats: cats.append(p['category'])
    return f'''</main>
<footer class="site-foot"><div class="wrap">
 <div><img src="/images/brand/logo-badge-cream.png" alt="Spurlock Cattle Co." width="1000" height="659" loading="lazy"></div>
 <div><h4>Cattle</h4><ul><li><a href="/cattle/">Cattle for sale</a></li><li><a href="/#show">Show ring</a></li><li><a href="/#farm">Our farm</a></li></ul></div>
 <div><h4>Shop</h4><ul><li><a href="/shop/">All products</a></li>{''.join(f'<li><a href="/shop/#{slug(c)}">{e(c)}</a></li>' for c in cats)}<li><a href="/order-status/">Order status</a></li><li><a href="/policies/">Shipping &amp; returns</a></li></ul></div>
 <div><h4>Contact</h4><ul><li>{e(CT.get('address1'))}<br>{e(CT.get('address2'))}</li>{f'<li><a href="tel:{TEL}">{e(CT["phone"])}</a></li>' if TEL else ''}<li><a href="mailto:{e(CT.get('email'))}">{e(CT.get('email'))}</a></li>{''.join(f'<li><a class="social" href="{e(u)}" {NEWTAB} aria-label="Spurlock Cattle Co. on {n}">{ICON["fb" if k == "facebook" else "ig"]}<span>{n}</span></a></li>' for k, u, n in SOCIAL)}</ul></div>
 <div class="copy">© {datetime.date.today().year} Spurlock Cattle Co. · Marysville, Ohio</div>
</div></footer>
<script src="/assets/store.js" defer></script>
<script>
document.querySelectorAll('form[data-mailto]').forEach(f=>f.addEventListener('submit',ev=>{{ev.preventDefault();
 const v=n=>(f.elements[n]?f.elements[n].value:'').trim();if(!v('name')||!v('email')||!v('message')){{f.reportValidity();return}}
 const body=['Name: '+v('name'),'Phone: '+v('phone'),'Email: '+v('email'),v('topic')?'About: '+v('topic'):'','',v('message')].filter((x,i)=>x||i===4).join('\\n');
 try{{window.gtag&&gtag('event','generate_lead',{{form:f.dataset.form||'contact'}});window.fbq&&fbq('track','Lead')}}catch(e){{}}
 f.querySelector('.ok-msg').style.display='block';location.href='mailto:'+f.dataset.mailto+'?subject='+encodeURIComponent(f.dataset.subject+(v('topic')?': '+v('topic'):''))+'&body='+encodeURIComponent(body)}}));
document.querySelectorAll('a[href^="tel:"]').forEach(a=>a.addEventListener('click',()=>{{try{{window.gtag&&gtag('event','call_click')}}catch(e){{}}}}));
</script>
</body>
</html>
'''

def contact_form(subject, topic_options=None, preset='', form='contact'):
    topics = topic_options or ['A show steer or feeder calf', 'The store / merch', 'Visiting the farm', 'Something else']
    opts = ''.join(f'<option{" selected" if t == preset else ""}>{e(t)}</option>' for t in topics)
    return f'''<form class="form" data-mailto="{e(CT.get('email'))}" data-subject="{e(subject)}" data-form="{form}" novalidate>
 <div class="row2"><label>Name<input name="name" autocomplete="name" required></label><label>Phone<input name="phone" type="tel" autocomplete="tel"></label></div>
 <label>Email<input name="email" type="email" autocomplete="email" required></label>
 <label>About<select name="topic">{opts}</select></label>
 <label>Message<textarea name="message" required></textarea></label>
 <button class="btn primary" type="submit">Send message</button>
 <div class="ok-msg" role="status">Your email app should open with your message ready to send. If it doesn't, email {e(CT.get('email'))}.</div>
</form>'''

def price_range(p):
    ps = [s['price'] for s in p['sizes']]; lo, hi = min(ps), max(ps)
    return money(lo) if lo == hi else 'From ' + money(lo)

def product_card(p, photo=None, title=None, text=None):
    first = p['colors'][0]
    sws = ''.join(f'<button class="sw" style="--c:{sw(c["name"])}" data-img="{img(c["img"])}" data-color="{e(c["name"])}" aria-label="{e(c["name"])}" aria-pressed="{str(i == 0).lower()}"></button>' for i, c in enumerate(p['colors'][:8]))
    return f'''<a class="card" href="/shop/{p['id']}/" data-cat="{e(p['category'])}">
 <div class="img{'' if photo else ' contain'}"><img src="{img(photo or first['img'])}" alt="{e(title or p['name'])}" loading="lazy" width="1000" height="1000"></div>
 <div class="body"><h3>{e(title or p['name'])}</h3>{f'<p>{rich(text)}</p>' if text else ''}<div class="price">{price_range(p)}</div>{'' if photo else f'<div class="swatches">{sws}</div>'}</div></a>'''

def calf_card(l):
    st = l.get('status', '')
    cls = 'sold' if 'sold' in st.lower() else 'available' if st.lower() == 'available' else ''
    ph = f'<img src="{img(l["photo"])}" alt="{e(l["title"])}" loading="lazy">' if l.get('photo') else '<div class="noph-card"><img src="/images/brand/steer-cream.png" alt=""></div>'
    det = ' · '.join(f"{d['value']}" for d in l.get('details', []) if d.get('value'))[:110]
    return f'''<a class="card" href="/cattle/{l['_slug']}/"><div class="img wide">{ph}</div>
 <div class="body"><span class="status {cls}">{e(st)}</span><h3>{e(l['title'])}</h3>{f'<p>{e(det)}</p>' if det else ''}<span class="link">View details →</span></div></a>'''

ORG = {
    '@context': 'https://schema.org', '@type': 'LocalBusiness', '@id': SITE + '/#business', 'name': 'Spurlock Cattle Co.',
    'description': 'Family-raised show steers and feeder calves from Marysville, Ohio, plus Spurlock Cattle Co. farm apparel.',
    'url': SITE + '/', 'logo': SITE + '/images/brand/logo-badge-black.png', 'image': SITE + '/images/brand/scc-sign.jpg',
    'telephone': TEL or None, 'email': CT.get('email'),
    'address': {'@type': 'PostalAddress', 'streetAddress': CT.get('address1'), 'addressLocality': 'Marysville', 'addressRegion': 'OH', 'postalCode': (re.findall(r'\d{5}', CT.get('address2', '')) or [''])[0], 'addressCountry': 'US'},
    'sameAs': [u for _, u, _ in SOCIAL],
    'areaServed': ['Union County, Ohio', 'Central Ohio'],
}
ORG = {k: v for k, v in ORG.items() if v}

def write(path, text):
    full = os.path.join(OUT, path.lstrip('/'))
    if path.endswith('/'): full = os.path.join(full, 'index.html')
    os.makedirs(os.path.dirname(full), exist_ok=True)
    open(full, 'w', encoding='utf-8').write(text)

PAGES = []
def page(path, title, desc, body, active='', image='images/brand/scc-sign.jpg', jsonld=(), og_type='website', priority='0.7'):
    write(path, head(title, desc, path, image, jsonld, og_type) + header(active) + body + footer())
    PAGES.append((path, priority))

# ---------- home ----------
# Editor markers: data-edit="path" (text, data-rich = links allowed), data-img="path" (photo),
# data-list="path" + data-item + data-f="field" (repeatable items), data-section="id" (movable home sections).
# The admin page's visual editor uses these to edit the live page in place. Visitors never see them.
def ed(path, rich_=False): return f' data-edit="{path}"' + (' data-rich' if rich_ else '')
HOME_SECTIONS = ['hero', 'trust', 'cattle', 'apparel', 'show', 'farm', 'contact']
SECTION_NAMES = {'hero': 'Top banner', 'trust': 'Trust strip', 'cattle': 'Cattle for sale', 'apparel': 'Apparel', 'show': 'Show ring', 'farm': 'Our farm', 'contact': 'Contact'}
def home_order():
    seen, out = set(), []
    for s in C.get('homeSections') or []:
        if isinstance(s, dict) and s.get('id') in HOME_SECTIONS and s['id'] not in seen: out.append(s); seen.add(s['id'])
    out += [{'id': i, 'hidden': False} for i in HOME_SECTIONS if i not in seen]
    return out

def paras(path, items):
    return f'<div data-list="{path}">' + ''.join(f'<p data-item data-f="" data-rich class="{"lede" if i == 0 else ""}" style="margin-top:{"16px" if i == 0 else "0"}">{rich(p)}</p>' for i, p in enumerate(items)) + '</div>'

def featured_card(i, f, p):
    first = p['colors'][0]; photo = f.get('photo') or ''
    return f'''<a class="card" href="/shop/{p['id']}/" data-cat="{e(p['category'])}">
 <div class="img{'' if photo else ' contain'}"><img data-img="store.featured.{i}.photo" data-fallback="{img(first['img'])}" src="{img(photo or first['img'])}" alt="{e(f.get('title') or p['name'])}" loading="lazy" width="1000" height="1000"></div>
 <div class="body"><h3{ed(f'store.featured.{i}.title')} data-ph="{e(p['name'])}">{e(f.get('title') or p['name'])}</h3><p class="opt"{ed(f'store.featured.{i}.text', True)}>{rich(f.get('text', ''))}</p><div class="price">{price_range(p)}</div></div></a>'''

ROSETTE = '<svg class="rosette" viewBox="0 0 300 380" role="img" aria-label="Grand champion rosette"><path d="M110 200L70 370L110 340L130 372L150 210Z" fill="#8C211B"/><path d="M190 200L230 370L190 340L170 372L150 210Z" fill="#6e1a15"/><circle cx="150" cy="150" r="128" fill="#A52B22"/><g fill="#DC5030">' + ''.join(f'<path d="M150 22l14 34h-28z" transform="rotate({r} 150 150)"/>' for r in range(0, 360, 30)) + '</g><circle cx="150" cy="150" r="78" fill="#F4EDDB"/><circle cx="150" cy="150" r="70" fill="none" stroke="#141210" stroke-width="3"/><text x="150" y="142" text-anchor="middle" font-family="Oswald,Arial Narrow,sans-serif" font-weight="700" font-size="30" fill="#141210">GRAND</text><text x="150" y="174" text-anchor="middle" font-family="Oswald,Arial Narrow,sans-serif" font-weight="700" font-size="26" fill="#141210">CHAMPION</text></svg>'

def build_home():
    h = C.get('hero', {}); a = C['about']; k = C['cattle']; sh = C['show']; st = C['store']; ct = CT
    avail = LISTINGS[:3]
    cattle_html = f'<div class="grid g3" data-note="Edit animals on the Cattle tab">{"".join(calf_card(l) for l in avail)}</div>' if avail else \
        f'<div class="card" style="padding:28px"><h3>New calves coming soon</h3><p style="color:var(--muted)">Nothing listed right now. Send us a note and we\'ll let you know when calves are ready.</p><a class="btn primary" href="#contact" style="width:max-content">Notify me about future calves</a></div>'
    feat = []
    for i, f in enumerate(st.get('featured', [])):
        p = next((p for p in PRODUCTS if p['id'] == f.get('product')), None)
        if p: feat.append(featured_card(i, f, p))
    types = ''.join(f'<div class="card" data-item><div class="body"><img src="/images/brand/steer-black.png" alt="" style="width:56px;height:auto" loading="lazy"><h3 data-f="title">{e(t["title"])}</h3><p data-f="text" data-rich>{rich(t["text"])}</p></div></div>' for t in k['types'])
    trust = ''.join(f'<li data-item><img src="/images/brand/steer-black.png" alt="" width="28" height="20"><span data-f="">{e(t)}</span></li>' for t in C.get('trust', ['Family owned', 'Ohio raised', 'Quality focused']))
    seasons = ''.join(f'<li data-item><div class="when" data-f="when">{e(s["when"])}</div><p data-f="text">{e(s["text"])}</p></li>' for s in sh['seasons'])
    facts = ''.join(f'<li data-item><b data-f="label">{e(f["label"])}</b><span data-f="value">{e(f["value"])}</span></li>' for f in a['facts'])
    phone = f'<li>{ICON["phone"]}<span><a href="tel:{TEL}"{ed("contact.phone")}>{e(ct["phone"])}</a></span></li>' if TEL else ''
    social = ''.join(f'<li>{ICON["fb" if k2 == "facebook" else "ig"]}<span><a href="{e(u)}" {NEWTAB}>Follow us on {n}</a></span></li>' for k2, u, n in SOCIAL)
    S = {}
    S['hero'] = f'''<section class="hero"><div class="wrap">
 <div>
  <div class="label"{ed('hero.eyebrow')}>{e(h.get('eyebrow', 'Family owned & operated · Marysville, Ohio'))}</div>
  <h1{ed('hero.title')}>{e(h.get('title') or C.get('tagline'))}</h1>
  <p class="lede"{ed('hero.text', True)}>{rich(h.get('text', ''))}</p>
  <div class="ctas"><a class="btn primary" href="/cattle/"{ed('hero.cta1')}>{e(h.get('cta1') or 'View available cattle')}</a><a class="btn" href="/shop/"{ed('hero.cta2')}>{e(h.get('cta2') or 'Shop farm apparel')}</a></div>
 </div>
 <div class="photo"><img data-img="hero.photo" src="{img(h.get('photo') or 'images/photos/our-herd.jpg')}" alt="Spurlock cattle in the pen" width="2000" height="1500" fetchpriority="high"></div>
</div></section>'''
    S['trust'] = f'<div class="trust"><ul data-list="trust">{trust}</ul></div>'
    S['cattle'] = f'''<section class="section" id="cattle"><div class="wrap">
 <div class="head-row"><div><div class="label"{ed('cattle.label')}>{e(k.get('label') or 'Find your next project')}</div><h2{ed('cattle.listTitle')}>{e(k.get('listTitle') or 'Cattle for sale')}</h2><p class="lede"{ed('cattle.intro', True)}>{rich(k['intro'])}</p></div><a class="btn" href="/cattle/">See all cattle</a></div>
 {cattle_html}
 <div class="grid g3" style="margin-top:24px" data-list="cattle.types">{types}</div>
</div></section>'''
    S['apparel'] = f'''<section class="section white" id="apparel"><div class="wrap">
 <div class="head-row"><div><div class="label"{ed('store.label')}>{e(st.get('label') or 'Farm life. Everyday wear.')}</div><h2{ed('store.title')}>{e(st.get('title') or 'Spurlock Cattle Co. apparel')}</h2><p class="lede"{ed('store.intro', True)}>{rich(st['intro'])}</p></div><a class="btn primary" href="/shop/">Shop all apparel</a></div>
 <div class="grid g4">{''.join(feat)}</div>
</div></section>'''
    S['show'] = f'''<section class="section dark" id="show"><div class="wrap">
 <div class="split">
  <div><div class="label"{ed('show.label')}>{e(sh.get('label') or 'From the show ring')}</div><h2{ed('show.title')}>{e(sh['title'])}</h2>{paras('show.paragraphs', sh['paragraphs'])}</div>
  <div>{ROSETTE}</div>
 </div>
 <ol class="seasons" aria-label="A year on the farm" data-list="show.seasons">{seasons}</ol>
</div></section>'''
    S['farm'] = f'''<section class="section" id="farm"><div class="wrap split">
 <div class="photo"><img data-img="about.photo" src="{img(a.get('photo') or 'images/brand/scc-sign.jpg')}" alt="The black steer Spurlock sign at the farm" loading="lazy"></div>
 <div><div class="label"{ed('about.label')}>{e(a.get('label') or 'Rooted in family. Built on quality.')}</div><h2{ed('about.title')}>{e(a['title'])}</h2>
  {paras('about.paragraphs', a['paragraphs'])}
  <ul class="facts" data-list="about.facts">{facts}</ul>
 </div>
</div></section>'''
    S['contact'] = f'''<section class="section white" id="contact"><div class="wrap split" style="align-items:start">
 <div><div class="label"{ed('contact.label')}>{e(ct.get('label') or 'Stay connected')}</div><h2{ed('contact.title')}>{e(ct.get('title') or 'Get in touch')}</h2><p class="lede" style="margin-top:16px"{ed('contact.intro', True)}>{rich(ct.get('intro'))}</p>
  <ul class="contact-lines">
   <li>{ICON['addr']}<span><span{ed('contact.address1')}>{e(ct.get('address1'))}</span><br><span{ed('contact.address2')}>{e(ct.get('address2'))}</span></span></li>
   {phone}
   <li>{ICON['mail']}<span><a href="mailto:{e(ct.get('email'))}"{ed('contact.email')}>{e(ct.get('email'))}</a></span></li>
   {social}
  </ul><p class="note"{ed('contact.note', True)}>{rich(ct.get('note'))}</p></div>
 {contact_form('Website inquiry')}
</div></section>'''
    body = '\n'.join(f'<div data-section="{s["id"]}" data-name="{SECTION_NAMES[s["id"]]}"{" hidden" if s.get("hidden") else ""}>{S[s["id"]]}</div>' for s in home_order())
    page('/', 'Spurlock Cattle Co. | Show Steers & Feeder Calves | Marysville, Ohio',
         'Family-raised show steers and feeder calves from Marysville, Union County, Ohio, plus Spurlock Cattle Co. farm apparel. See cattle for sale and shop tees, youth shirts and onesies.',
         body, jsonld=[ORG, {'@context': 'https://schema.org', '@type': 'WebSite', 'name': 'Spurlock Cattle Co.', 'url': SITE + '/'}], priority='1.0')

# ---------- shop ----------
def build_shop():
    cats = []
    for p in PRODUCTS:
        if p['category'] not in cats: cats.append(p['category'])
    chips = ''.join(f'<button class="chip" aria-pressed="{str(c == "All").lower()}" data-cat="{e(c)}" id="{slug(c)}">{e(c)}</button>' for c in ['All'] + cats)
    body = f'''<div class="wrap">
 <div class="shop-head"><div class="label">Made to order in the USA</div><h1 style="font-size:clamp(36px,4vw,52px)"{ed('store.pageTitle')}>{e(C['store'].get('pageTitle') or 'Spurlock Cattle Co. store')}</h1>
 <p class="lede" style="margin-top:10px"><span{ed('store.intro', True)}>{rich(C['store']['intro'])}</span> {f"Free shipping on orders of {money(SHIP['freeOver'])} or more." if SHIP.get('freeOver') else ''}</p>{f'<p class="mto">{e(MAKE_TXT)}</p>' if MAKE_TXT else ''}</div>
 <div class="chips" role="group" aria-label="Filter products">{chips}</div>
 <div class="grid g4" id="shopGrid" style="padding-bottom:72px">{''.join(product_card(p) for p in PRODUCTS)}</div>
</div>
<script>{{const h=decodeURIComponent(location.hash.slice(1));const b=h&&document.getElementById(h);if(b&&b.classList.contains('chip'))setTimeout(()=>b.click(),0)}}</script>'''
    ld = {'@context': 'https://schema.org', '@type': 'ItemList', 'itemListElement': [{'@type': 'ListItem', 'position': i + 1, 'url': f"{SITE}/shop/{p['id']}/"} for i, p in enumerate(PRODUCTS)]}
    page('/shop/', 'Farm Apparel: Cattle Tees, Youth Shirts & Onesies | Spurlock Cattle Co.',
         'Shop Spurlock Cattle Co. farm apparel: cattle tees, the Ice Cream Drip Tee, youth shirts, baby onesies and more. Made to order in the USA.',
         body, active='/shop/', image='images/photos/kids-ice-cream-tees.jpg', jsonld=[ld], priority='0.9')

def build_product(p):
    lo = min(s['price'] for s in p['sizes'])
    colors_btns = ''.join(f'<button class="sw" style="--c:{sw(c["name"])};width:36px;height:36px" data-color="{e(c["name"])}" aria-label="{e(c["name"])}" aria-pressed="{str(i == 0).lower()}"></button>' for i, c in enumerate(p['colors']))
    size_btns = ''.join(f'<button class="opt" data-size="{e(s["name"])}" aria-pressed="false">{e(s["name"])}</button>' for s in p['sizes'])
    thumbs = ''.join(f'<button data-color="{e(c["name"])}" aria-label="{e(c["name"])}" aria-pressed="{str(i == 0).lower()}"><img src="{img(c["img"])}" alt="" loading="lazy"></button>' for i, c in enumerate(p['colors'])) if len(p['colors']) > 1 else ''
    prices = ''.join(f'<tr><td>{e(s["name"])}</td><td>{money(s["price"])}</td></tr>' for s in p['sizes'])
    ch = p.get('sizeChart') or {}
    chart = ''
    if ch.get('rows'):
        chart = ('<details id="sizechart"><summary>Size chart</summary><div style="overflow-x:auto"><table class="size-table"><tr>'
                 + ''.join(f'<th>{e(h)}</th>' for h in ch.get('headers', [])) + '</tr>'
                 + ''.join('<tr>' + ''.join(f'<td>{e(v)}</td>' for v in r) + '</tr>' for r in ch['rows'])
                 + '</table></div><p style="font-size:14px;color:var(--muted);margin-top:8px">Measurements are in inches.</p></details>')
    ship_txt = f"{money(SHIP.get('flatRate', 0))} flat-rate shipping in the U.S." + (f" Free shipping on orders of {money(SHIP['freeOver'])} or more." if SHIP.get('freeOver') else '')
    pol = C.get('policies', {})
    details = p.get('details') or 'Made to order in the USA for Spurlock Cattle Co.'
    body = f'''<div class="wrap">
 <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/shop/">Shop</a> / <a href="/shop/#{slug(p['category'])}">{e(p['category'])}</a></nav>
 <div class="pdp">
  <div class="gallery"><div class="main"><img id="mainImg" src="{img(p['colors'][0]['img'])}" alt="{e(p['name'])} in {e(p['colors'][0]['name'])}" width="1000" height="1000" fetchpriority="high"></div><div class="thumbs">{thumbs}</div></div>
  <div class="buy" id="buy" data-id="{e(p['id'])}">
   <div class="label">{e(p['category'])}</div>
   <h1>{e(p['name'])}</h1>
   <div class="price" id="price">{price_range(p)}</div>
   <p style="color:var(--muted)">{rich(p.get('blurb'))}</p>
   <div class="opt-label">Color: <span id="colorName">{e(p['colors'][0]['name'])}</span></div><div class="opts">{colors_btns}</div>
   <div class="opt-label">Size{' <a href="#sizechart" class="sclink" style="font-weight:600;font-size:15px;margin-left:8px">Size chart</a>' if chart else ''}</div><div class="opts">{size_btns}</div>
   <div class="opt-label">Quantity</div><div class="qty"><button id="qMinus" aria-label="Less">−</button><output id="qtyOut">1</output><button id="qPlus" aria-label="More">+</button></div>
   <div class="addrow"><button class="btn primary" id="addBtn" disabled>Choose a size</button></div>
   {f'<p class="mto">{e(MAKE_TXT)}</p>' if MAKE_TXT else ''}
   <div class="info">
    <details open><summary>Shipping &amp; delivery</summary><p>{e(ship_txt)} {rich(pol.get('shipping', ''))}</p></details>
    <details><summary>Returns &amp; exchanges</summary><p>{rich(pol.get('returns', ''))} <a href="/policies/">Full policy</a></p></details>
    <details><summary>Product details</summary><p>{rich(details)}</p></details>
    {chart}
    <details><summary>Prices by size</summary><table class="size-table"><tr><th>Size</th><th>Price</th></tr>{prices}</table></details>
   </div>
  </div>
 </div>
</div>'''
    offer_ship = {'@type': 'OfferShippingDetails', 'shippingRate': {'@type': 'MonetaryAmount', 'value': SHIP.get('flatRate', 0), 'currency': 'USD'}, 'shippingDestination': {'@type': 'DefinedRegion', 'addressCountry': 'US'}}
    if make_range():
        lo_d, hi_d = make_range()
        offer_ship['deliveryTime'] = {'@type': 'ShippingDeliveryTime', 'handlingTime': {'@type': 'QuantitativeValue', 'minValue': lo_d, 'maxValue': hi_d, 'unitCode': 'DAY'}, 'transitTime': {'@type': 'QuantitativeValue', 'minValue': 2, 'maxValue': 5, 'unitCode': 'DAY'}}
    variants = []
    for c in p['colors']:
        for s in p['sizes']:
            if is_off(p, c['name'], s['name']): continue
            variants.append({'@type': 'Product', 'sku': f"{p['id']}-{slug(c['name'])}-{slug(s['name'])}", 'name': f"{p['name']} - {c['name']} / {s['name']}", 'color': c['name'], 'size': s['name'], 'image': absimg(c['img']),
                             'offers': {'@type': 'Offer', 'url': f"{SITE}/shop/{p['id']}/?color={quote_plus(c['name'])}", 'price': f"{s['price']:.2f}", 'priceCurrency': 'USD', 'availability': 'https://schema.org/OutOfStock' if (p.get('stock') or {}).get(c['name'] + '|' + s['name']) == 0 else 'https://schema.org/InStock', 'itemCondition': 'https://schema.org/NewCondition', 'shippingDetails': offer_ship}})
    ld = {'@context': 'https://schema.org', '@type': 'ProductGroup', 'name': p['name'], 'description': p.get('blurb', ''), 'url': f"{SITE}/shop/{p['id']}/", 'productGroupID': p['id'],
          'brand': {'@type': 'Brand', 'name': 'Spurlock Cattle Co.'}, 'image': [absimg(c['img']) for c in p['colors']], 'variesBy': ['https://schema.org/color', 'https://schema.org/size'], 'hasVariant': variants}
    crumbs = {'@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': [
        {'@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE + '/'}, {'@type': 'ListItem', 'position': 2, 'name': 'Shop', 'item': SITE + '/shop/'}, {'@type': 'ListItem', 'position': 3, 'name': p['name'], 'item': f"{SITE}/shop/{p['id']}/"}]}
    page(f"/shop/{p['id']}/", f"{p['name']} | Spurlock Cattle Co.", f"{p.get('blurb', '')} {len(p['colors'])} color{'s' if len(p['colors']) > 1 else ''}, from {money(lo)}. Made to order in the USA.".strip(),
         body, active='/shop/', image=p['colors'][0]['img'], jsonld=[ld, crumbs], og_type='product', priority='0.8')

# ---------- cattle ----------
def build_cattle():
    k = C['cattle']
    grid = f'<div class="grid g3">{"".join(calf_card(l) for l in LISTINGS)}</div>' if LISTINGS else '<p class="lede">No cattle listed right now. Send us a note below and we\'ll let you know when calves are ready.</p>'
    body = f'''<div class="wrap">
 <div class="shop-head"><div class="label">Show steers &amp; feeder calves · Marysville, Ohio</div><h1 style="font-size:clamp(36px,4vw,52px)"{ed('cattle.listTitle')}>{e(k.get('listTitle') or 'Cattle for sale')}</h1><p class="lede" style="margin-top:10px"{ed('cattle.intro', True)}>{rich(k['intro'])}</p></div>
 <div style="padding:16px 0 32px" data-note="Edit animals on the Cattle tab">{grid}</div><p class="note"{ed('cattle.note', True)}>{rich(k.get('note'))}</p>
</div>
<section class="section white" id="contact"><div class="wrap split" style="align-items:start"><div><div class="label">Looking for a calf?</div><h2>Tell us what you need</h2><p class="lede" style="margin-top:16px">Let us know what you're looking for and when. We'll reach out when we have a calf that fits.</p></div>{contact_form('Calf inquiry', preset='A show steer or feeder calf', form='calf')}</div></section>'''
    page('/cattle/', 'Ohio Feeder Calves & Show Steers for Sale | Spurlock Cattle Co.',
         'Feeder calves and show steers for sale in Marysville, Union County, Ohio. Family raised, well started and sold private treaty for fair and youth projects.', body, active='/cattle/', image='images/photos/our-herd.jpg', priority='0.9')
    for l in LISTINGS:
        st = l.get('status', '')
        cls = 'sold' if 'sold' in st.lower() else 'available' if st.lower() == 'available' else ''
        ph = f'<img src="{img(l["photo"])}" alt="{e(l["title"])}">' if l.get('photo') else '<div class="noph"><img src="/images/brand/steer-cream.png" alt=""></div>'
        specs = ''.join(f'<tr><th>{e(d["label"])}</th><td>{e(d["value"])}</td></tr>' for d in l.get('details', []) if d.get('label') or d.get('value'))
        sold = 'sold' in st.lower()
        body = f'''<div class="wrap">
 <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/cattle/">Cattle</a></nav>
 <div class="calf">
  <div class="photo">{ph}</div>
  <div><span class="status {cls}">{e(st)}</span><h1 style="font-size:clamp(32px,3.6vw,46px);margin-top:12px">{e(l['title'])}</h1>
   <table class="specs">{specs}</table>
   {'<p class="lede">This one has found a new home. See our other cattle or ask about upcoming calves.</p><a class="btn primary" href="/cattle/">See available cattle</a>' if sold else f'<a class="btn primary" href="#inquire">Inquire about this calf</a>{f" <a class=\"btn\" href=\"tel:{TEL}\">Call or text</a>" if TEL else ""}'}
  </div>
 </div>
</div>
<section class="section white" id="inquire"><div class="wrap split" style="align-items:start"><div><div class="label">Inquire</div><h2>Ask about this calf</h2><p class="lede" style="margin-top:16px">We'll get back to you quickly. Calls and texts are welcome too.</p></div>{contact_form('Calf inquiry: ' + l['title'], topic_options=[l['title']], preset=l['title'], form='calf')}</div></section>'''
        desc = f"{l['title']} from Spurlock Cattle Co., Marysville, Ohio. " + '; '.join(f"{d['label']}: {d['value']}" for d in l.get('details', []) if d.get('value'))
        page(f"/cattle/{l['_slug']}/", f"{l['title']} | Spurlock Cattle Co.", desc[:300], body, active='/cattle/', image=l.get('photo') or 'images/photos/our-herd.jpg', priority='0.8')

# ---------- policies + 404 ----------
def build_policies():
    pol = C.get('policies', {})
    ship_txt = f"We charge {money(SHIP.get('flatRate', 0))} flat-rate shipping to U.S. addresses." + (f" Orders of {money(SHIP['freeOver'])} or more ship free." if SHIP.get('freeOver') else '')
    body = f'''<div class="wrap" style="padding:48px var(--pad) 80px;max-width:820px">
 <h1 style="font-size:clamp(34px,4vw,48px)">Shipping &amp; returns</h1>
 <h2 style="font-size:26px;margin-top:36px">Shipping</h2><p>{e(ship_txt)}</p>{f'<p><strong>{e(MAKE_TXT)}</strong></p>' if MAKE_TXT else ''}<p{ed('policies.shipping', True)}>{rich(pol.get('shipping', ''))}</p>
 <h2 style="font-size:26px;margin-top:36px">Returns &amp; exchanges</h2><p{ed('policies.returns', True)}>{rich(pol.get('returns', ''))}</p>
 <h2 style="font-size:26px;margin-top:36px">Questions</h2><p>Email <a href="mailto:{e(CT.get('email'))}">{e(CT.get('email'))}</a>{f' or call <a href="tel:{TEL}">{e(CT["phone"])}</a>' if TEL else ''}.</p>
</div>'''
    page('/policies/', 'Shipping & Returns | Spurlock Cattle Co.', 'Shipping rates, delivery and returns for Spurlock Cattle Co. apparel orders.', body, priority='0.3')
    write('/404.html', head('Page not found | Spurlock Cattle Co.', 'Page not found.', '/404.html') + header() +
          '<div class="wrap" style="padding:80px var(--pad);text-align:center"><h1>This page wandered off</h1><p class="lede" style="margin:16px auto 28px">Let\'s get you back to the herd.</p><div class="ctas" style="justify-content:center"><a class="btn primary" href="/cattle/">See cattle</a><a class="btn" href="/shop/">Shop apparel</a></div></div>' + footer())

# ---------- order status ----------
def build_order_status():
    api = json.dumps((P.get('checkoutUrl') or '').rstrip('/'))
    mail = e(CT.get('email', ''))
    call = (' or call <a href="tel:%s">%s</a>' % (TEL, e(CT.get('phone', '')))) if TEL else ''
    body = '''<div class="wrap" style="padding:48px var(--pad) 80px;max-width:760px">
 <div class="label">Your order</div>
 <h1 style="font-size:clamp(34px,4vw,48px)">Check your order status</h1>
 <p class="lede" style="margin:12px 0 24px">Enter the email you ordered with and the ZIP code it ships to.</p>
 <form class="form" id="osForm" novalidate>
  <div class="row2"><label>Email<input name="email" type="email" autocomplete="email" required></label><label>ZIP code<input name="zip" inputmode="numeric" autocomplete="postal-code" maxlength="10" required></label></div>
  <button class="btn primary" type="submit">Find my order</button>
 </form>
 <div id="osOut" class="os-out" role="status" aria-live="polite"></div>
 <p style="margin-top:28px;color:var(--muted)">Everything is custom made to order, so __SHIPWHEN__ Questions? Email <a href="mailto:__MAIL__">__MAIL__</a>__CALL__.</p>
</div>
<script>
(function(){var API=__API__;var STEPS=['Order received','Being made','Shipped','Delivered'];
var f=document.getElementById('osForm'),out=document.getElementById('osOut');
var help='Please email us and we will look it up for you.';
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function day(t){return new Date(t*1000).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'})}
function msg(t){out.innerHTML='<p class="os-msg">'+esc(t)+'</p>'}
function card(o){var at=o.status==='Canceled'?-1:STEPS.indexOf(o.status);
 var h='<article class="os-card"><div class="os-head"><div><div class="label">Order '+esc(o.no)+'</div><div class="os-date">Placed '+day(o.date)+' &middot; $'+(o.total/100).toFixed(2)+'</div></div><span class="os-badge'+(o.status==='Canceled'?' off':'')+'">'+esc(o.status)+'</span></div>';
 if(at>=0)h+='<ol class="os-steps">'+STEPS.map(function(s,i){return '<li class="'+(i<=at?'done':'')+(i===at?' now':'')+'">'+s+'</li>'}).join('')+'</ol>';
 if(o.tracking)h+='<p class="os-track">'+esc(o.carrier||'Tracking')+' tracking: '+(o.trackUrl?'<a href="'+esc(o.trackUrl)+'" target="_blank" rel="noopener">'+esc(o.tracking)+'</a>':esc(o.tracking))+'</p>';
 h+='<ul class="os-items">'+(o.items||[]).map(function(i){return '<li>'+(i.qty>1?i.qty+' &times; ':'')+esc(i.name)+(i.color?' &middot; '+esc(i.color):'')+(i.size?' &middot; '+esc(i.size):'')+'</li>'}).join('')+'</ul></article>';
 return h}
f.addEventListener('submit',function(ev){ev.preventDefault();var btn=f.querySelector('button');
 var email=f.elements.email.value.trim(),zip=f.elements.zip.value.trim();
 if(!email||!zip){msg('Enter your email and ZIP code.');return}
 btn.disabled=true;btn.textContent='Looking...';out.innerHTML='';
 fetch(API+'/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:email,zip:zip})})
 .then(function(r){return r.json().then(function(j){return{r:r,j:j}})})
 .then(function(x){var j=x.j;
  if(!x.r.ok&&j&&j.error&&/ZIP|email/i.test(j.error)&&!/cart/i.test(j.error))return msg(j.error);
  if(!x.r.ok||!Array.isArray(j.orders))return msg('Order lookup is not working right now. '+help);
  if(!j.orders.length)return msg('We could not find an order for that email and ZIP code. Check for typos, or try the email on your receipt. Still stuck? '+help);
  out.innerHTML=j.orders.map(card).join('')})
 .catch(function(){msg('Order lookup is not working right now. '+help)})
 .then(function(){btn.disabled=false;btn.textContent='Find my order'})});
})();
</script>'''.replace('__API__', api).replace('__MAIL__', mail).replace('__CALL__', call).replace('__SHIPWHEN__', e(f'please allow {MAKE} for it to be made before it ships.' if MAKE else 'please allow a little extra time for it to be made before it ships.'))
    page('/order-status/', 'Order Status | Spurlock Cattle Co.', 'Check the status and tracking of your Spurlock Cattle Co. order with your email and ZIP code.', body, priority='0.3')

# ---------- copy static + build ----------
def main():
    if os.path.exists(OUT): shutil.rmtree(OUT)
    os.makedirs(OUT)
    for name in ['images', 'assets', 'admin.html', 'thanks.html', 'favicon.png', 'content.json', 'CNAME', '.nojekyll']:
        src = os.path.join(ROOT, name)
        if os.path.isdir(src): shutil.copytree(src, os.path.join(OUT, name))
        elif os.path.exists(src): shutil.copy2(src, os.path.join(OUT, name))
    # The live product list holds only what's for sale, so the shop, cart and checkout all follow the admin's Show / N settings.
    live = {k: v for k, v in P.items() if k != 'products'}; live['products'] = PRODUCTS
    open(os.path.join(OUT, 'products.json'), 'w', encoding='utf-8').write(json.dumps(live, ensure_ascii=False, indent=1))
    build_home(); build_shop(); [build_product(p) for p in PRODUCTS]; build_cattle(); build_policies(); build_order_status()
    # old shop.html links keep working
    write('/shop.html', '<!DOCTYPE html><meta charset="utf-8"><title>Shop</title><link rel="canonical" href="https://spurlockcattle.com/shop/"><meta http-equiv="refresh" content="0;url=/shop/"><script>var p=new URLSearchParams(location.search).get("p");location.replace(p?"/shop/"+encodeURIComponent(p)+"/":"/shop/")</script>')
    sm = ''.join(f'<url><loc>{SITE}{p}</loc><lastmod>{TODAY}</lastmod><priority>{pr}</priority></url>' for p, pr in PAGES)
    write('/sitemap.xml', f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{sm}</urlset>\n')
    write('/robots.txt', f'User-agent: *\nAllow: /\nDisallow: /admin.html\nDisallow: /thanks.html\n\nSitemap: {SITE}/sitemap.xml\n')
    print(f'Built {len(PAGES)} pages into _site/')

if __name__ == '__main__':
    main()
