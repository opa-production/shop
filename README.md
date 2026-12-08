# ardena shop

Official ardena merch store, served at **shop.ardena.co.ke**. Plain HTML, CSS and
JavaScript, no build step.

| File | What it holds |
|---|---|
| `index.html` | Hero, product grid, cart and checkout drawer |
| `products.js` | The catalogue: names, prices (KES), sizes, images |
| `config.js` | API address, delivery options and fees, demo mode |
| `app.js` | Cart, checkout steps, M-Pesa and card payment flow |
| `payment-result.html` | Where Paystack sends buyers after a card payment |
| `SHOP_BACKEND.md` | The API endpoints the backend needs to provide |

## Run locally

Serve the folder with any static server, for example `npx serve .`, and open it.
On localhost the shop runs in demo mode: the whole checkout works and nothing is
charged. Add `?demo=1` to use demo mode on a deployed copy.

## Change products or prices

Edit `products.js`. The product designs are the `assets/Ardena ... .png` originals, exported to `assets/products/` as square WebP (`name.webp` at 1080 px, `name-sm.webp` at 480 px).
Prices must also match the backend, which is the source of truth for totals.

## Deploy

Vercel, framework preset "Other", no build command, output directory `.`.
Domain: `shop.ardena.co.ke`, a CNAME in Cloudflare pointing to Vercel.
