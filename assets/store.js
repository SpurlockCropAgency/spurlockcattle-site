// Spurlock Cattle Co. cart: works on every page. Prices come from /products.json;
// checkout goes through the Cloudflare helper whose address is products.json "checkoutUrl".
{
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = n => '$' + n.toFixed(2);
  let DATA = {products: [], shipping: {flatRate: 0, freeOver: 0}, checkoutUrl: ''};
  let cart = [];
  try { cart = JSON.parse(localStorage.getItem('scc-cart') || '[]') } catch (e) {}
  // Discount code: checked with the checkout helper, then sent with the cart. The helper re-checks it at checkout.
  let promo = null;
  try { promo = JSON.parse(localStorage.getItem('scc-code') || 'null') } catch (e) {}
  const persist = () => { try { localStorage.setItem('scc-cart', JSON.stringify(cart)); localStorage.setItem('scc-code', JSON.stringify(promo)) } catch (e) {} };
  const find = id => DATA.products.find(p => p.id === id && !p.hidden);
  // Stock: products.json "stock" holds counts by "Color|Size". No number means not counted (always for sale); 0 means sold out.
  const left = (p, color, size) => { const v = p && p.stock && p.stock[color + '|' + size]; return typeof v === 'number' ? v : 99 };
  // "off" lists Color|Size pairs set to N (not offered) in the admin: hidden on the site.
  const isOff = (p, color, size) => !!(p && p.off && p.off.includes(color + '|' + size));
  const info = l => { const p = find(l.id); if (!p) return null; const s = p.sizes.find(s => s.name === l.size), c = p.colors.find(c => c.name === l.color); return s && c && !isOff(p, c.name, s.name) ? {p, s, c} : null };
  const track = (name, params) => { try { window.gtag && gtag('event', name, params); window.fbq && fbq('track', name === 'add_to_cart' ? 'AddToCart' : name === 'begin_checkout' ? 'InitiateCheckout' : name, params) } catch (e) {} };

  // drawer markup
  document.body.insertAdjacentHTML('beforeend', `
  <dialog id="cart" class="drawer" aria-labelledby="cartTitle">
    <div class="dh"><h2 id="cartTitle">Your cart</h2><button class="xbtn" data-close aria-label="Close cart">×</button></div>
    <ul class="lines" id="cartLines"></ul>
    <div class="dfoot">
      <div class="shipbar" id="shipbar"></div>
      <div class="row"><span>Subtotal</span><span id="cSub">$0.00</span></div>
      <div class="row codeoff" id="cOffRow" hidden><span id="cOffName">Discount</span><span id="cOff"></span></div>
      <div class="row"><span>Shipping</span><span id="cShip">—</span></div>
      <div class="row total"><span>Total</span><span id="cTot">$0.00</span></div>
      <form class="codebox" id="codeForm"><input id="codeIn" placeholder="Discount code" autocomplete="off" autocapitalize="characters" aria-label="Discount code"><button class="btn" id="codeBtn">Apply</button></form>
      <div class="codeon" id="codeOn" hidden><span id="codeTxt"></span><button type="button" class="rm" id="codeRm">Remove</button></div>
      <div class="codemsg" id="codeMsg" role="alert"></div>
      <div class="dmsg" id="cMsg" role="alert"></div>
      <button class="btn primary" id="checkout">Check out</button>
      <div class="mto" id="cMake" hidden></div>
      <div class="note" style="text-align:center">Secure checkout by Stripe. Taxes, if any, are figured at checkout.</div>
    </div>
  </dialog><div class="toast" id="toast" role="status"></div>`);

  function totals() {
    let sub = 0; cart.forEach(l => { const i = info(l); if (i) sub += i.s.price * l.qty });
    const sh = DATA.shipping || {}; let ship = !cart.length ? 0 : (sh.freeOver && sub >= sh.freeOver ? 0 : sh.flatRate || 0);
    let off = 0;
    if (promo && cart.length) { off = promo.percent ? Math.round(sub * promo.percent) / 100 : Math.min(sub, (promo.amount || 0) / 100); if (promo.freeShip) ship = 0 }
    return {sub, off, ship, tot: sub - off + ship};
  }
  function render() {
    if (DATA.products.length) cart = cart.filter(info);
    document.querySelectorAll('[data-cart-count]').forEach(b => b.textContent = cart.reduce((a, l) => a + l.qty, 0));
    $('#cartLines').innerHTML = !cart.length ? '<li class="empty">Your cart is empty.</li>' : cart.map((l, i) => { const x = info(l); if (!x) return '';
      return `<li class="line"><img src="/${esc(x.c.img)}" alt=""><div><div class="n">${esc(x.p.name)}</div><div class="v">${esc(l.color)} · ${esc(l.size)}</div><button class="rm" data-rm="${i}">Remove</button></div>
      <div class="r"><strong>${money(x.s.price * l.qty)}</strong><div class="qty"><button data-dq="${i}" data-d="-1" aria-label="Less">−</button><output>${l.qty}</output><button data-dq="${i}" data-d="1" aria-label="More">+</button></div></div></li>` }).join('');
    const t = totals(), sh = DATA.shipping || {};
    $('#cSub').textContent = money(t.sub); $('#cShip').textContent = !cart.length ? '—' : t.ship ? money(t.ship) : 'Free'; $('#cTot').textContent = money(t.tot);
    $('#cOffRow').hidden = !t.off; $('#cOff').textContent = '−' + money(t.off); $('#cOffName').textContent = promo ? `Code ${promo.code}` : 'Discount';
    $('#codeForm').hidden = !!promo || !cart.length; $('#codeOn').hidden = !promo || !cart.length;
    if (promo) $('#codeTxt').innerHTML = `<strong>${esc(promo.code)}</strong>: ${esc(promo.label)}`;
    const mk = (sh.makeDays || '').trim(); $('#cMake').hidden = !cart.length || !mk; $('#cMake').textContent = mk ? `Custom made to order: allow ${mk} before it ships.` : '';
    $('#shipbar').textContent = !cart.length || !sh.freeOver || (promo && promo.freeShip) ? '' : t.sub >= sh.freeOver ? 'You get free shipping!' : `Add ${money(sh.freeOver - t.sub)} more for free shipping.`;
    $('#checkout').disabled = !cart.length;
  }
  const save = () => { persist(); render() };
  function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 2400) }
  window.SCC = {
    add(id, color, size, qty) {
      const p = find(id), lim = Math.min(20, left(p, color, size));
      if (!p || isOff(p, color, size)) return toast('Sorry, that one is not available');
      if (lim <= 0) return toast('Sorry, that one just sold out');
      const ex = cart.find(l => l.id === id && l.color === color && l.size === size);
      if (ex) ex.qty = Math.min(lim, ex.qty + qty); else cart.push({id, color, size, qty: Math.min(lim, qty)});
      save(); toast(`Added ${p ? p.name : 'item'} to your cart`);
      track('add_to_cart', {currency: 'USD', value: p ? p.sizes.find(s => s.name === size).price * qty : 0, items: [{item_id: id, item_name: p && p.name, item_variant: color + ' / ' + size, quantity: qty}]});
    },
    open() { render(); $('#cart').showModal() }, data: () => DATA,
  };

  async function checkout() {
    const m = $('#cMsg'); m.style.display = 'none';
    if (!DATA.checkoutUrl) { m.textContent = 'Online checkout is almost ready. Until then, message us on Facebook or email us to order.'; m.style.display = 'block'; return }
    const b = $('#checkout'); b.disabled = true; b.textContent = 'Opening secure checkout…';
    track('begin_checkout', {currency: 'USD', value: totals().tot});
    try {
      const r = await fetch(DATA.checkoutUrl, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({items: cart, code: promo ? promo.code : ''})});
      const j = await r.json();
      if (j.codeError) { promo = null; save(); codeMsg(j.error + ' It was removed, so check out again or try another code.'); b.disabled = false; b.textContent = 'Check out'; return }
      if (!r.ok || !j.url) throw new Error(j.error || 'Checkout failed');
      location.href = j.url;
    } catch (err) { m.textContent = 'Sorry, checkout could not open: ' + err.message + '. Please try again.'; m.style.display = 'block'; b.disabled = false; b.textContent = 'Check out' }
  }

  document.addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.hasAttribute('data-open-cart')) SCC.open();
    else if (t.hasAttribute('data-close')) t.closest('dialog').close();
    else if (t.dataset.rm) { cart.splice(+t.dataset.rm, 1); save() }
    else if (t.dataset.dq) { const l = cart[+t.dataset.dq]; l.qty = Math.max(1, Math.min(20, l.qty + +t.dataset.d)); save() }
    else if (t.id === 'checkout') checkout();
  });
  const codeMsg = t => { $('#codeMsg').textContent = t || '' };
  $('#codeForm').addEventListener('submit', async e => {
    e.preventDefault(); const code = $('#codeIn').value.trim().toUpperCase(); if (!code) return;
    const b = $('#codeBtn'); b.disabled = true; b.textContent = '…'; codeMsg('');
    try {
      const r = await fetch(new URL('code', DATA.checkoutUrl), {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({code, subtotal: totals().sub})});
      const j = await r.json(); if (!r.ok || !j.ok) throw new Error(j.error || 'That code did not work.');
      promo = {code: j.code, label: j.label, freeShip: j.freeShip, percent: j.percent, amount: j.amount}; $('#codeIn').value = ''; save();
    } catch (err) { codeMsg(err.message) }
    b.disabled = false; b.textContent = 'Apply';
  });
  $('#codeRm').addEventListener('click', () => { promo = null; codeMsg(''); save() });
  $('#cart').addEventListener('click', e => { if (e.target.id === 'cart') e.target.close() });

  // ---------- shop page: filters + swatches ----------
  const grid = $('#shopGrid');
  if (grid) {
    document.addEventListener('click', e => {
      const c = e.target.closest('.chip');
      if (c) { document.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x === c)); const cat = c.dataset.cat;
        grid.querySelectorAll('.card').forEach(k => k.hidden = cat !== 'All' && k.dataset.cat !== cat); return }
      const s = e.target.closest('.card .sw');
      if (s) { e.preventDefault(); const card = s.closest('.card'); card.querySelector('.img img').src = s.dataset.img;
        card.querySelectorAll('.sw').forEach(x => x.setAttribute('aria-pressed', x === s)); card.href = card.href.split('?')[0] + '?color=' + encodeURIComponent(s.dataset.color) }
    });
  }

  // ---------- product page buy box ----------
  const buy = $('#buy');
  function initBuy() {
    if (!buy) return; const p = find(buy.dataset.id); if (!p) { buy.querySelector('.addrow').innerHTML = '<p>This item is not available right now.</p>'; return }
    const q = new URLSearchParams(location.search).get('color');
    const sel = {color: (p.colors.find(c => c.name === q) || p.colors[0]).name, size: p.sizes.length === 1 ? p.sizes[0].name : null, qty: 1};
    const draw = () => {
      const avail = p.sizes.filter(z => !isOff(p, sel.color, z.name));
      if (sel.size && isOff(p, sel.color, sel.size)) sel.size = null;
      if (!sel.size && avail.length === 1 && left(p, sel.color, avail[0].name) > 0) sel.size = avail[0].name;
      if (sel.size && left(p, sel.color, sel.size) <= 0) sel.size = avail.length === 1 ? sel.size : null;
      const c = p.colors.find(c => c.name === sel.color), s = p.sizes.find(s => s.name === sel.size), n = s ? left(p, sel.color, s.name) : 99;
      sel.qty = Math.max(1, Math.min(sel.qty, n));
      $('#mainImg').src = '/' + c.img; $('#mainImg').alt = `${p.name} in ${c.name}`;
      $('#colorName').textContent = c.name; $('#qtyOut').textContent = sel.qty;
      document.querySelectorAll('[data-color]').forEach(b => b.setAttribute('aria-pressed', b.dataset.color === sel.color));
      document.querySelectorAll('[data-size]').forEach(b => { const no = isOff(p, sel.color, b.dataset.size), out = left(p, sel.color, b.dataset.size) <= 0; b.hidden = no; b.setAttribute('aria-pressed', b.dataset.size === sel.size); b.disabled = out || no; b.classList.toggle('soldout', out); b.title = out ? 'Sold out in ' + sel.color : '' });
      const allOut = avail.every(z => left(p, sel.color, z.name) <= 0);
      const lo = Math.min(...avail.map(s => s.price)), hi = Math.max(...avail.map(s => s.price));
      $('#price').textContent = s ? money(s.price) : lo === hi ? money(lo) : money(lo) + ' – ' + money(hi);
      const add = $('#addBtn'); add.disabled = !sel.size || allOut || n <= 0;
      add.textContent = allOut ? `Sold out in ${sel.color}` : n <= 0 ? 'Sold out' : sel.size ? `Add to cart — ${money(s.price * sel.qty)}` : 'Choose a size';
    };
    buy.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.color) sel.color = b.dataset.color;
      else if (b.dataset.size) sel.size = b.dataset.size;
      else if (b.id === 'qMinus') sel.qty = Math.max(1, sel.qty - 1);
      else if (b.id === 'qPlus') sel.qty = Math.min(20, sel.qty + 1, sel.size ? left(p, sel.color, sel.size) : 20);
      else if (b.id === 'addBtn') { SCC.add(p.id, sel.color, sel.size, sel.qty); return }
      else return; draw();
    });
    document.querySelectorAll('.thumbs [data-color]').forEach(b => b.addEventListener('click', () => { sel.color = b.dataset.color; draw() }));
    draw();
    try { window.gtag && gtag('event', 'view_item', {currency: 'USD', items: [{item_id: p.id, item_name: p.name}]}) } catch (e) {}
  }

  document.addEventListener('click', e => { const a = e.target.closest('.sclink'); const d = document.getElementById('sizechart'); if (!a || !d) return; e.preventDefault(); d.open = true; d.scrollIntoView({behavior: 'smooth', block: 'start'}) });
  render();
  fetch('/products.json', {cache: 'no-cache'}).then(r => r.json()).then(d => { DATA = d; render(); initBuy() }).catch(() => {});
}
