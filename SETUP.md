# Spurlock Cattle Co. site: how it works

## How the site is built
`tools/build.py` turns `content.json` (farm page text, cattle listings) and `products.json` (store) into every page:
home, /shop/, one page per product (/shop/<id>/), /cattle/ and one page per animal, /policies/, sitemap.xml, robots.txt.
The GitHub Action in `.github/workflows/deploy.yml` runs it on every save and publishes to GitHub Pages.
Styles: `assets/site.css`. Cart and checkout: `assets/store.js`. Brand rules: `docs/brand-guide.md`.

## Admin page: spurlockcattle.com/admin.html
Edit cattle for sale, store products, prices, photos, shipping and all farm page text, then click **Save and publish**.
Log in with a GitHub fine-grained token: Only select repositories, pick `spurlockcattle-site`, and set Contents to Read and write.
Farm page text lives in `content.json`; the store lives in `products.json`. Uploaded photos go in `images/uploads/`.

- **Website:** `index.html` (home), `shop.html` (store), `thanks.html` (after payment)
- **Products and prices:** `products.json`. Change a price here and both the shop and the checkout use the new price.
  - `fulfill` is `"Ninja POD"` or `"In-house"`. It prints on every order, so you know who makes each item.
  - `shipping`: `flatRate` (dollars) and `freeOver` (free shipping at or above this subtotal; `0` turns it off).
- **Photos:** `images/`. The "Download images" GitHub Action copies anything in `images/download-list.txt`.
- **Checkout helper:** `worker/checkout-worker.js` runs on Cloudflare and talks to Stripe.
- **Hosting:** GitHub Pages, custom domain `spurlockcattle.com` (`CNAME` file).

## Turning on payments (one time)

1. **Stripe:** make a free account at stripe.com and finish the business details so you can take payments.
   Then go to Developers → API keys and copy the **Secret key** (starts with `sk_live_`).
   Use the `sk_test_` key first if you want to test with Stripe's test card 4242 4242 4242 4242.
2. **Cloudflare:** make a free account at dash.cloudflare.com.
   Go to Workers & Pages → Create → Create Worker, name it `scc-checkout`, and click Deploy.
   Click **Edit code**, delete what's there, paste everything from `worker/checkout-worker.js`, then click **Deploy**.
3. In that Worker, go to Settings → Variables and Secrets → Add. Pick type **Secret**, name it `STRIPE_SECRET_KEY`, paste your Stripe secret key as the value, and save.
4. Copy the Worker's address (looks like `https://scc-checkout.<your-name>.workers.dev`).
   Put it in `shop.html` on the line `const CHECKOUT_URL = '';`, between the quotes.
5. **Order emails:** in Stripe, go to Settings → Notifications and turn on emails for **Successful payments**.
   In Settings → Customer emails, turn on **Successful payments** so customers get receipts.

## Each order

- Stripe emails you. In the Stripe dashboard (Payments), each order shows the items, color, size, `Fulfill: Ninja POD` or `In-house`, the shipping address and the phone number.
- **Ninja POD items:** place the order in your Ninja Print on Demand account by hand, using the customer's address.
- **In-house items:** press, pack and ship.

## Before you cancel Shopify

- Make sure every product photo shows on spurlockcattle.com/shop.html. They're copied into this repo, so they won't disappear when Shopify does.
- Disconnect Ninja POD from Shopify so orders don't get double-entered.
- Sales tax is not turned on. Ask your accountant whether you need it; Stripe Tax can add it later.
