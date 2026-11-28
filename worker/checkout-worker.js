// Spurlock Cattle Co. checkout helper (Cloudflare Worker)
//
// The shop sends the cart here. This helper looks up the real prices in
// https://spurlockcattle.com/products.json (so nobody can change a price in
// their browser), then asks Stripe for a secure checkout page and sends the
// customer there.
//
// Needs one secret in Cloudflare: STRIPE_SECRET_KEY (your Stripe secret key).
// You paste that into Cloudflare yourself; it never goes in this file or on GitHub.

const SITE = 'https://spurlockcattle.com';
const ALLOWED_ORIGINS = [SITE, 'https://www.spurlockcattle.com'];

export default {
  async fetch(request, env) {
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
    // Physical goods with shipping: Stripe's Managed Payments (for digital products) must be off.
    params.append('managed_payments[enabled]', 'false');
    params.append('success_url', `${SITE}/thanks.html`);
    params.append('cancel_url', `${SITE}/shop.html`);
    (ship.countries || ['US']).forEach((c, i) => params.append(`shipping_address_collection[allowed_countries][${i}]`, c));
    params.append('shipping_options[0][shipping_rate_data][type]', 'fixed_amount');
    params.append('shipping_options[0][shipping_rate_data][display_name]', freeShip ? 'Free shipping' : 'Standard shipping');
    params.append('shipping_options[0][shipping_rate_data][fixed_amount][amount]', shipCents);
    params.append('shipping_options[0][shipping_rate_data][fixed_amount][currency]', 'usd');
    params.append('phone_number_collection[enabled]', 'true');
    params.append('billing_address_collection', 'auto');
    // Order summary saved on the payment so it shows in your Stripe dashboard and order emails.
    const text = summary.join('\n');
    params.append('metadata[order]', text.slice(0, 500));
    params.append('payment_intent_data[description]', text.slice(0, 1000));
    params.append('custom_text[submit][message]', 'Everything is made to order. We will email you when your order ships.');

    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params,
    });
    const session = await res.json();
    if (!res.ok) return reply({ error: (session.error && session.error.message) || 'Stripe error' }, 502);
    return reply({ url: session.url });
  },
};
