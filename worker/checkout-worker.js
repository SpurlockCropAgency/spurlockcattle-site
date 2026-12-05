// Spurlock Cattle Co. checkout helper (Cloudflare Worker)
//
// POST /          The shop sends the cart here. Prices are looked up in
//                 https://spurlockcattle.com/products.json (so nobody can change
//                 a price in their browser), then Stripe makes a secure checkout page.
// POST /webhook   Stripe calls this after a payment. The signature is checked,
//                 then (optionally) an order email is sent to you with every
//                 item, size, color, who makes it, and the ship-to address.
// POST /status    Order status page: a customer's email + ZIP code returns their
//                 orders with status and tracking. Nothing else about the order.
// POST /admin/orders, /admin/order
//                 Orders tab on the admin page: list orders, set status and tracking.
//                 Only works with the same GitHub admin key the admin page uses.
//                 Status and tracking are saved on the order in Stripe (metadata).
//
// Cloudflare secrets (Worker > Settings > Variables and Secrets), never in this file:
//   STRIPE_SECRET_KEY      Stripe restricted key (rk_...) with Checkout Sessions: Write
//   STRIPE_WEBHOOK_SECRET  Signing secret (whsec_...) from the Stripe webhook endpoint
//   RESEND_API_KEY         Optional: resend.com key, to email you each order
//   NOTIFY_EMAIL           Optional: where order emails go
//   FROM_EMAIL             Optional: verified sender, e.g. orders@spurlockcattle.com
//                          (needed to email customers when an order ships)

const SITE = 'https://spurlockcattle.com';
const ALLOWED_ORIGINS = [SITE, 'https://www.spurlockcattle.com'];
const STRIPE_VERSION = '2026-11-18.endive';
const REPO = 'SpurlockCropAgency/spurlockcattle-site';
const STATUSES = ['Order received', 'Being made', 'Shipped', 'Delivered', 'Canceled'];
const CARRIERS = {
  USPS: n => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${encodeURIComponent(n)}`,
  UPS: n => `https://www.ups.com/track?tracknum=${encodeURIComponent(n)}`,
  FedEx: n => `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(n)}`,
};
const TAX_CODE = 'txcd_30011000'; // Stripe tax code for clothing; a product can set its own taxCode
const orderNo = id => 'SCC-' + String(id).slice(-6).toUpperCase();

const stripe = (env, path, init = {}) =>
  fetch('https://api.stripe.com/v1/' + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      'Stripe-Version': STRIPE_VERSION,
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(init.headers || {}),
    },
  }).then(async r => ({ ok: r.ok, data: await r.json() }));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/webhook') return webhook(request, env);
    const origin = request.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : SITE,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Key',
      'Vary': 'Origin',
    };
    const reply = (obj, status = 200) =>
      new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return reply({ error: 'Not found' }, 404);
    if (!env.STRIPE_SECRET_KEY) return reply({ error: 'Store is not set up yet' }, 500);
    let body;
    try { body = await request.json(); } catch { return reply({ error: 'Bad request' }, 400); }
    const path = url.pathname.replace(/\/+$/, '');
    if (path === '/status') return orderStatus(body, env, reply);
    if (path === '/admin/orders' || path === '/admin/order' || path === '/admin/discounts') {
      if (!(await isAdmin(request.headers.get('X-Admin-Key'))))
        return reply({ error: 'Your admin key did not work. Log out and back in on the admin page.' }, 401);
      if (path === '/admin/discounts') return adminDiscounts(body, env, reply);
      return path === '/admin/orders' ? adminOrders(body, env, reply) : adminUpdate(body, env, reply);
    }
    return checkout(body, env, reply);
  },
};

// ---------------- checkout ----------------
async function checkout(body, env, reply) {
  const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
  if (!items.length) return reply({ error: 'Your cart is empty' }, 400);

  let catalog;
  try { catalog = await fetch(`${SITE}/products.json`, { cf: { cacheTtl: 60 } }).then(r => r.json()); }
  catch { return reply({ error: 'Could not load the product list' }, 502); }

  // Sales tax: on when "Charge sales tax at checkout" is checked in the admin (Shipping & checkout).
  // Stripe Tax adds it on top of the price, only for states registered in Stripe > Tax > Registrations.
  const autoTax = !!(catalog.shipping && catalog.shipping.autoTax);
  const params = new URLSearchParams();
  let subtotal = 0;
  const summary = [];

  for (let i = 0; i < items.length; i++) {
    const it = items[i] || {};
    const p = catalog.products.find(p => p.id === it.id && !p.hidden);
    const size = p && p.sizes.find(s => s.name === it.size);
    const color = p && p.colors.find(c => c.name === it.color);
    const qty = Math.max(1, Math.min(20, parseInt(it.qty, 10) || 1));
    if (!p || !size || !color) return reply({ error: 'An item in your cart is no longer available' }, 400);
    const cents = Math.round(size.price * 100);
    subtotal += cents * qty;
    const k = `line_items[${i}]`;
    params.append(`${k}[quantity]`, qty);
    params.append(`${k}[price_data][currency]`, 'usd');
    params.append(`${k}[price_data][unit_amount]`, cents);
    params.append(`${k}[price_data][product_data][name]`, `${p.name} - ${color.name} / ${size.name}`);
    params.append(`${k}[price_data][product_data][description]`, `Fulfill: ${p.fulfill}`);
    params.append(`${k}[price_data][product_data][images][0]`, `${SITE}/${color.img}`);
    params.append(`${k}[price_data][tax_behavior]`, 'exclusive');
    params.append(`${k}[price_data][product_data][tax_code]`, p.taxCode || TAX_CODE);
    summary.push(`${qty}x ${p.name} | ${color.name} | ${size.name} | ${p.fulfill}`);
  }

  const ship = catalog.shipping || {};
  const freeShip = ship.freeOver && subtotal >= Math.round(ship.freeOver * 100);
  const shipCents = freeShip ? 0 : Math.round((ship.flatRate || 0) * 100);

  params.append('mode', 'payment');
  // Shipped physical goods: Stripe's Managed Payments (digital products only) must be off.
  params.append('managed_payments[enabled]', 'false');
  params.append('integration_identifier', 'spurlock-shop-k3v9q2xz');
  params.append('success_url', `${SITE}/thanks.html?order={CHECKOUT_SESSION_ID}`);
  params.append('cancel_url', `${SITE}/shop/`);
  (ship.countries || ['US']).forEach((c, i) => params.append(`shipping_address_collection[allowed_countries][${i}]`, c));
  params.append('shipping_options[0][shipping_rate_data][type]', 'fixed_amount');
  params.append('shipping_options[0][shipping_rate_data][display_name]', freeShip ? 'Free shipping' : 'Standard shipping');
  params.append('shipping_options[0][shipping_rate_data][fixed_amount][amount]', shipCents);
  params.append('shipping_options[0][shipping_rate_data][fixed_amount][currency]', 'usd');
  // Shipping is never taxed (Seth's choice, Dec 2026): Stripe's nontaxable code, even when Stripe Tax is
  // switched on for the whole account. Products are taxed on top of the price where Stripe Tax applies.
  params.append('shipping_options[0][shipping_rate_data][tax_behavior]', 'exclusive');
  params.append('shipping_options[0][shipping_rate_data][tax_code]', 'txcd_00000000');
  if (autoTax) params.append('automatic_tax[enabled]', 'true');
  params.append('allow_promotion_codes', 'true'); // discount code box at checkout (codes are made on the admin's Discounts tab)
  params.append('phone_number_collection[enabled]', 'true');
  params.append('billing_address_collection', 'auto');
  const text = summary.join('\n');
  params.append('metadata[order]', text.slice(0, 500));
  params.append('payment_intent_data[description]', text.slice(0, 1000));
  params.append('metadata[status]', 'Order received');
  const make = String(ship.makeDays || '').trim().slice(0, 60);
  params.append('custom_text[submit][message]', `${make ? `Everything is custom made to order. Please allow ${make} for your order to be made before it ships.` : 'Everything is made to order.'} Check on your order anytime at spurlockcattle.com/order-status with your email and ZIP code.`);

  const { ok, data } = await stripe(env, 'checkout/sessions', { method: 'POST', body: params });
  if (!ok) return reply({ error: (data.error && data.error.message) || 'Stripe error' }, 502);
  return reply({ url: data.url });
}

// ---------------- order status (customers) ----------------
const zip5 = z => String(z || '').replace(/[^0-9]/g, '').slice(0, 5);
const shipTo = s => (s.collected_information && s.collected_information.shipping_details) || s.shipping_details || {};
const paid = s => s.payment_status === 'paid' || s.payment_status === 'no_payment_required';
const itemsOf = (s, withFulfill) => String((s.metadata && s.metadata.order) || '').split('\n').filter(Boolean)
  .map(l => { const [name, color, size, fulfill] = l.split(' | '); return withFulfill ? { name, color, size, fulfill } : { name, color, size }; });
const tracking = m => {
  const t = (m && m.tracking) || '', c = (m && m.carrier) || '';
  return { carrier: c, tracking: t, trackUrl: t && CARRIERS[c] ? CARRIERS[c](t) : '' };
};

async function orderStatus(body, env, reply) {
  const email = String(body.email || '').trim(), zip = zip5(body.zip);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || zip.length !== 5) return reply({ error: 'Enter the email you ordered with and your 5-digit ZIP code.' }, 400);
  const found = new Map();
  for (const e of [...new Set([email, email.toLowerCase()])]) {
    const r = await stripe(env, `checkout/sessions?status=complete&limit=30&customer_details[email]=${encodeURIComponent(e)}`);
    if (!r.ok) return reply({ error: 'Order lookup is not working right now. Please email us.' }, 502);
    r.data.data.forEach(s => found.set(s.id, s));
  }
  const orders = [...found.values()]
    .filter(s => paid(s) && zip5((shipTo(s).address || {}).postal_code) === zip)
    .sort((a, b) => b.created - a.created).slice(0, 10)
    .map(s => ({ no: orderNo(s.id), date: s.created, total: s.amount_total, items: itemsOf(s, false),
      status: STATUSES.includes(s.metadata && s.metadata.status) ? s.metadata.status : 'Order received', ...tracking(s.metadata) }));
  return reply({ orders });
}

// ---------------- orders tab (admin) ----------------
async function isAdmin(key) {
  if (!key || key.length > 300) return false;
  const r = await fetch(`https://api.github.com/repos/${REPO}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/vnd.github+json', 'User-Agent': 'scc-checkout' },
  }).catch(() => null);
  if (!r || !r.ok) return false;
  const j = await r.json().catch(() => ({}));
  return !!(j.permissions && j.permissions.push);
}

async function adminOrders(body, env, reply) {
  const after = /^cs_[A-Za-z0-9_]+$/.test(body.after || '') ? `&starting_after=${body.after}` : '';
  const r = await stripe(env, `checkout/sessions?status=complete&limit=50${after}`);
  if (!r.ok) return reply({ error: (r.data.error && r.data.error.message) || 'Stripe error' }, 502);
  const orders = r.data.data.filter(paid).map(s => {
    const sd = shipTo(s), a = sd.address || {}, cd = s.customer_details || {};
    return { id: s.id, no: orderNo(s.id), date: s.created, total: s.amount_total, name: sd.name || cd.name || '', email: cd.email || '',
      place: [a.city, a.state].filter(Boolean).join(', '), items: itemsOf(s, true), phone: cd.phone || '',
      ship: { name: sd.name || cd.name || '', line1: a.line1 || '', line2: a.line2 || '', city: a.city || '', state: a.state || '', zip: a.postal_code || '' },
      status: STATUSES.includes(s.metadata && s.metadata.status) ? s.metadata.status : 'Order received', ...tracking(s.metadata) };
  });
  const last = r.data.data[r.data.data.length - 1];
  return reply({ orders, more: !!r.data.has_more, after: last ? last.id : '' });
}

async function adminUpdate(body, env, reply) {
  const id = String(body.id || ''), status = String(body.status || ''), carrier = String(body.carrier || ''), num = String(body.tracking || '').replace(/\s+/g, '').slice(0, 60);
  if (!/^cs_[A-Za-z0-9_]+$/.test(id) || !STATUSES.includes(status)) return reply({ error: 'Bad request' }, 400);
  if (carrier && !CARRIERS[carrier] && carrier !== 'Other') return reply({ error: 'Pick USPS, UPS, FedEx or Other' }, 400);
  const params = new URLSearchParams();
  params.append('metadata[status]', status);
  params.append('metadata[carrier]', carrier);
  params.append('metadata[tracking]', num);
  if (status === 'Shipped') params.append('metadata[shipped_at]', String(Math.floor(Date.now() / 1000)));
  const r = await stripe(env, `checkout/sessions/${id}`, { method: 'POST', body: params });
  if (!r.ok) return reply({ error: (r.data.error && r.data.error.message) || 'Stripe error' }, 502);
  const s = r.data;
  let emailed = false, emailNote = '';
  if (body.notify && status === 'Shipped') {
    const to = s.customer_details && s.customer_details.email;
    if (!env.RESEND_API_KEY || !env.FROM_EMAIL) emailNote = 'Shipping emails are not set up yet, so the customer was not emailed.';
    else if (!to) emailNote = 'This order has no email address.';
    else {
      const t = tracking(s.metadata);
      const lines = [
        `Hi ${(shipTo(s).name || '').split(' ')[0] || 'there'},`, '',
        `Your Spurlock Cattle Co. order ${orderNo(s.id)} has shipped.`,
        t.tracking ? `${t.carrier} tracking: ${t.tracking}` : '', t.trackUrl ? `Track it: ${t.trackUrl}` : '', '',
        `Check on your order anytime: ${SITE}/order-status/`, '',
        'Thank you for supporting our family farm!', 'Spurlock Cattle Co.',
      ].filter((l, i, a) => l || a[i - 1]);
      const m = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env.FROM_EMAIL, to: [to], reply_to: env.NOTIFY_EMAIL || undefined,
          subject: `Your Spurlock Cattle Co. order ${orderNo(s.id)} has shipped`, text: lines.join('\n') }),
      }).catch(() => null);
      emailed = !!(m && m.ok);
      if (!emailed) emailNote = 'Saved, but the shipping email did not send.';
    }
  }
  return reply({ ok: true, status, ...tracking(s.metadata), emailed, emailNote });
}

// ---------------- discounts tab (admin) ----------------
// Codes are Stripe promotion codes on top of one-time coupons, so Stripe checks limits, dates and minimums
// at checkout and the discount shows on the receipt and in reports.
async function adminDiscounts(body, env, reply) {
  const err = r => reply({ error: (r.data && r.data.error && r.data.error.message) || 'Stripe error' }, 502);
  if (body.action === 'toggle') {
    if (!/^promo_[A-Za-z0-9]+$/.test(body.id || '')) return reply({ error: 'Bad request' }, 400);
    const r = await stripe(env, `promotion_codes/${body.id}`, { method: 'POST', body: new URLSearchParams({ active: body.active ? 'true' : 'false' }) });
    return r.ok ? reply({ ok: true }) : err(r);
  }
  if (body.action === 'create') {
    const code = String(body.code || '').trim().toUpperCase(), kind = body.kind === 'amount' ? 'amount' : 'percent';
    const value = Number(body.value), min = Number(body.min || 0), uses = parseInt(body.uses || 0, 10);
    if (!/^[A-Z0-9-]{3,30}$/.test(code)) return reply({ error: 'Codes need 3 to 30 letters, numbers or dashes.' }, 400);
    if (!(value > 0) || (kind === 'percent' && value > 100)) return reply({ error: kind === 'percent' ? 'Pick a percent from 1 to 100.' : 'Pick a dollar amount above $0.' }, 400);
    const cp = new URLSearchParams({ duration: 'once', name: code.slice(0, 40) });
    if (kind === 'percent') cp.append('percent_off', String(Math.round(value * 100) / 100));
    else { cp.append('amount_off', String(Math.round(value * 100))); cp.append('currency', 'usd'); }
    const c = await stripe(env, 'coupons', { method: 'POST', body: cp });
    if (!c.ok) return err(c);
    const pp = new URLSearchParams({ 'promotion[type]': 'coupon', 'promotion[coupon]': c.data.id, code });
    if (uses > 0) pp.append('max_redemptions', String(uses));
    if (body.ends && /^\d{4}-\d{2}-\d{2}$/.test(body.ends)) pp.append('expires_at', String(Math.floor(Date.parse(body.ends + 'T23:59:59-06:00') / 1000)));
    if (min > 0) { pp.append('restrictions[minimum_amount]', String(Math.round(min * 100))); pp.append('restrictions[minimum_amount_currency]', 'usd'); }
    if (body.firstOnly) pp.append('restrictions[first_time_transaction]', 'true');
    const p = await stripe(env, 'promotion_codes', { method: 'POST', body: pp });
    if (!p.ok) { await stripe(env, `coupons/${c.data.id}`, { method: 'DELETE' }); return err(p); }
    return reply({ ok: true });
  }
  const [pr, cr] = await Promise.all([stripe(env, 'promotion_codes?limit=100'), stripe(env, 'coupons?limit=100')]);
  if (!pr.ok) return err(pr);
  const coupons = new Map(((cr.ok && cr.data.data) || []).map(c => [c.id, c]));
  const cid = pc => { const x = (pc.promotion && pc.promotion.coupon) || pc.coupon; return typeof x === 'string' ? x : x && x.id; };
  const codes = pr.data.data.map(pc => {
    const c = coupons.get(cid(pc)) || (typeof pc.coupon === 'object' ? pc.coupon : {}) || {}, r = pc.restrictions || {};
    return { id: pc.id, code: pc.code, active: pc.active, used: pc.times_redeemed || 0, max: pc.max_redemptions || 0, ends: pc.expires_at || 0,
      min: r.minimum_amount || 0, firstOnly: !!r.first_time_transaction, percent: c.percent_off || 0, amount: c.amount_off || 0, created: pc.created };
  });
  return reply({ ok: true, codes });
}

// ---------------- webhook ----------------
async function webhook(request, env) {
  if (request.method !== 'POST') return new Response('Not found', { status: 404 });
  const payload = await request.text();
  if (!env.STRIPE_WEBHOOK_SECRET || !(await verifySignature(payload, request.headers.get('Stripe-Signature') || '', env.STRIPE_WEBHOOK_SECRET)))
    return new Response('Bad signature', { status: 400 });

  const event = JSON.parse(payload);
  const type = event.type;
  if (type !== 'checkout.session.completed' && type !== 'checkout.session.async_payment_succeeded')
    return new Response('ignored', { status: 200 });

  const s = event.data.object;
  if (s.payment_status === 'unpaid') return new Response('waiting for payment', { status: 200 });

  // Paid: email the order if email is set up. Stripe also emails the customer's
  // receipt and lists the order under Payments in the dashboard.
  if (env.RESEND_API_KEY && env.NOTIFY_EMAIL) {
    // Grouped by who makes it, so the email is a to-do list: what to order in Ninja, what to press at home.
    const items = itemsOf(s, true);
    const fmt = i => `  - ${i.name} | ${i.color || ''} | Size ${i.size || ''}`;
    const ninja = items.filter(i => /ninja/i.test(i.fulfill || '')), home = items.filter(i => !/ninja/i.test(i.fulfill || ''));
    const rows = items.length ? items : [{ name: (s.metadata && s.metadata.order) || '' }];
    const sd = shipTo(s), a = sd.address || {}, cd = s.customer_details || {};
    const td = s.total_details || {};
    const lines = [
      `New order ${orderNo(s.id)}: $${(s.amount_total / 100).toFixed(2)}` + (td.amount_tax ? ` (includes $${(td.amount_tax / 100).toFixed(2)} sales tax: set it aside)` : ''), '',
      ...(ninja.length ? ['ORDER IN NINJA POD (Admin > Orders > "Copy for Ninja" copies all of this):', ...ninja.map(fmt), ''] : []),
      ...(home.length ? ['MAKE IN-HOUSE:', ...home.map(fmt), ''] : []),
      'SHIP TO:', sd.name || cd.name || '',
      [a.line1, a.line2].filter(Boolean).join(', '),
      `${a.city || ''}, ${a.state || ''} ${a.postal_code || ''}`,
      `Phone: ${cd.phone || ''}   Email: ${cd.email || ''}`, '',
      'When it ships: Admin > Orders > set Shipped + tracking: https://spurlockcattle.com/admin.html',
      `Stripe: https://dashboard.stripe.com/payments/${s.payment_intent || ''}`,
    ];
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.FROM_EMAIL || 'Spurlock Cattle Co. <onboarding@resend.dev>',
        to: [env.NOTIFY_EMAIL],
        subject: `New order ${orderNo(s.id)}: ${[ninja.length ? ninja.length + ' Ninja' : '', home.length ? home.length + ' in-house' : ''].filter(Boolean).join(' + ') || rows.length + ' item(s)'} · $${(s.amount_total / 100).toFixed(2)}`,
        text: lines.join('\n'),
      }),
    });
  }
  return new Response('ok', { status: 200 });
}

// Stripe signature: header "t=<ts>,v1=<hex>", hex = HMAC_SHA256(secret, `${t}.${payload}`), 5-minute tolerance.
async function verifySignature(payload, header, secret) {
  const t = parseInt((header.split(',').find(p => p.startsWith('t=')) || '').slice(2), 10);
  const sigs = header.split(',').filter(p => p.startsWith('v1=')).map(p => p.slice(3));
  if (!t || !sigs.length || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`));
  const hex = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
  return sigs.some(s => s.length === hex.length && timingSafeEqual(s, hex));
}
function timingSafeEqual(a, b) { let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
