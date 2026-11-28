// Spurlock Cattle Co. checkout helper (Cloudflare Worker)
//
// POST /          The shop sends the cart here. Prices are looked up in
//                 https://spurlockcattle.com/products.json (so nobody can change
//                 a price in their browser), then Stripe makes a secure checkout page.
// POST /webhook   Stripe calls this after a payment. The signature is checked,
//                 then (optionally) an order email is sent to you with every
//                 item, size, color, who makes it, and the ship-to address.
//
// Cloudflare secrets (Worker > Settings > Variables and Secrets), never in this file:
//   STRIPE_SECRET_KEY      Stripe restricted key (rk_...) with Checkout Sessions: Write
//   STRIPE_WEBHOOK_SECRET  Signing secret (whsec_...) from the Stripe webhook endpoint
//   RESEND_API_KEY         Optional: resend.com key, to email you each order
//   NOTIFY_EMAIL           Optional: where order emails go
//   FROM_EMAIL             Optional: verified sender, e.g. orders@spurlockcattle.com

const SITE = 'https://spurlockcattle.com';
const ALLOWED_ORIGINS = [SITE, 'https://www.spurlockcattle.com'];
const STRIPE_VERSION = '2026-11-18.endive';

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
    return checkout(request, env);
  },
};

// ---------------- checkout ----------------
async function checkout(request, env) {
  const origin = request.headers.get('Origin') || '';
  const cors = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : SITE,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
  const reply = (obj, status = 200) =>
    new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (request.method !== 'POST') return reply({ error: 'Not found' }, 404);
  if (!env.STRIPE_SECRET_KEY) return reply({ error: 'Store is not set up yet' }, 500);

  let body;
  try { body = await request.json(); } catch { return reply({ error: 'Bad request' }, 400); }
  const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
  if (!items.length) return reply({ error: 'Your cart is empty' }, 400);

  let catalog;
  try { catalog = await fetch(`${SITE}/products.json`, { cf: { cacheTtl: 60 } }).then(r => r.json()); }
  catch { return reply({ error: 'Could not load the product list' }, 502); }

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
    summary.push(`${qty}x ${p.name} | ${color.name} | ${size.name} | ${p.fulfill}`);
  }

  const ship = catalog.shipping || {};
  const freeShip = ship.freeOver && subtotal >= Math.round(ship.freeOver * 100);
  const shipCents = freeShip ? 0 : Math.round((ship.flatRate || 0) * 100);

  params.append('mode', 'payment');
  // Shipped physical goods: Stripe's Managed Payments (digital products only) must be off.
  params.append('managed_payments[enabled]', 'false');
  params.append('integration_identifier', 'spurlock-shop-k3v9q2xz');
  params.append('success_url', `${SITE}/thanks.html`);
  params.append('cancel_url', `${SITE}/shop.html`);
  (ship.countries || ['US']).forEach((c, i) => params.append(`shipping_address_collection[allowed_countries][${i}]`, c));
  params.append('shipping_options[0][shipping_rate_data][type]', 'fixed_amount');
  params.append('shipping_options[0][shipping_rate_data][display_name]', freeShip ? 'Free shipping' : 'Standard shipping');
  params.append('shipping_options[0][shipping_rate_data][fixed_amount][amount]', shipCents);
  params.append('shipping_options[0][shipping_rate_data][fixed_amount][currency]', 'usd');
  params.append('phone_number_collection[enabled]', 'true');
  params.append('billing_address_collection', 'auto');
  const text = summary.join('\n');
  params.append('metadata[order]', text.slice(0, 500));
  params.append('payment_intent_data[description]', text.slice(0, 1000));
  params.append('custom_text[submit][message]', 'Everything is made to order. We will email you when your order ships.');

  const { ok, data } = await stripe(env, 'checkout/sessions', { method: 'POST', body: params });
  if (!ok) return reply({ error: (data.error && data.error.message) || 'Stripe error' }, 502);
  return reply({ url: data.url });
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
    const li = await stripe(env, `checkout/sessions/${s.id}/line_items?limit=100&expand[]=data.price.product`);
    const rows = li.ok
      ? li.data.data.map(l => `${l.quantity} x ${l.description}  (${(l.price && l.price.product && l.price.product.description) || ''})`)
      : [(s.metadata && s.metadata.order) || ''];
    const sd = (s.collected_information && s.collected_information.shipping_details) || s.shipping_details || {};
    const a = sd.address || {};
    const cd = s.customer_details || {};
    const lines = [
      `New Spurlock Cattle Co. order: $${(s.amount_total / 100).toFixed(2)}`, '',
      ...rows, '',
      'Ship to:', sd.name || cd.name || '',
      [a.line1, a.line2].filter(Boolean).join(', '),
      `${a.city || ''}, ${a.state || ''} ${a.postal_code || ''}`, '',
      `Email: ${cd.email || ''}   Phone: ${cd.phone || ''}`,
      `Stripe: https://dashboard.stripe.com/payments/${s.payment_intent || ''}`,
    ];
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.FROM_EMAIL || 'Spurlock Cattle Co. <onboarding@resend.dev>',
        to: [env.NOTIFY_EMAIL],
        subject: `New order $${(s.amount_total / 100).toFixed(2)}: ${rows.length} item${rows.length > 1 ? 's' : ''}`,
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
