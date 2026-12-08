# Shop backend contract

The shop at shop.ardena.co.ke is a static site. It talks to the main API at
`https://api.ardena.xyz/api/v1` (set in `config.js`). Until these endpoints
exist, run the shop in demo mode (`?demo=1`, or any localhost URL): the full
checkout works but nothing is sent and nobody is charged.

Payments ride the same rails as car bookings: M-Pesa STK push and a Paystack
card page, confirmed by polling.

All endpoints are public (no login). CORS must allow `https://shop.ardena.co.ke`.

## 1. Create an order

`POST /shop/orders`

```json
{
  "items": [
    { "sku": "hoodie", "size": "L", "color": "Black", "quantity": 1 },
    { "sku": "cap", "size": null, "color": null, "quantity": 2 }
  ],
  "customer": { "name": "Jane Wanjiku", "phone": "254712345678", "email": "jane@example.com" },
  "delivery": { "method": "courier", "town": "Nairobi", "address": "Kilimani, Argwings Kodhek Rd", "notes": "" }
}
```

- `sku` values are the `id`s in `products.js`. `size` is required for products with `sizes`, `color` for products with `colors` (hoodie, tee and notebook set: Black, White, Gray; bottle: Blue, Navy; wristband: Blue, White).
- `delivery.method` is one of `pickup`, `nakuru`, `courier` (fees in `config.js`).
- **The server must look up prices and delivery fees itself.** Never trust totals from the browser.

Response `201`:

```json
{ "order_id": "shp_8f2k1", "order_number": "ARD-104233", "subtotal": 6800, "delivery_fee": 450, "total": 7250 }
```

Errors: `4xx` with `{ "detail": "Human readable message" }`. The message is shown to the buyer as is.

## 2a. Pay with M-Pesa

`POST /shop/orders/{order_id}/pay/mpesa`

```json
{ "phone_number": "254712345678" }
```

Sends an STK push for the order total. Response `200`: `{ "status": "pending" }`.

## 2b. Pay with card

`POST /shop/orders/{order_id}/pay/card`

```json
{ "email": "jane@example.com", "callback_url": "https://shop.ardena.co.ke/payment-result" }
```

Initialises a Paystack transaction and returns:

```json
{ "authorization_url": "https://checkout.paystack.com/abc123", "reference": "shp_8f2k1_1" }
```

Paystack redirects to `callback_url?reference=...` when done. That page hands
control back to the shop tab, which keeps polling (step 3).

## 3. Payment status

`GET /shop/orders/{order_id}/payment-status`

```json
{ "status": "pending" }
```

`status` is one of `pending`, `completed`, `failed`, `cancelled`. Optional
`message` is shown to the buyer on failure. The shop polls every 3.5 s, for
about 2 minutes on M-Pesa and 7 minutes on card.

## After payment

- Email the receipt to `customer.email` with the order number.
- Notify the team (orders inbox or admin dashboard) so someone calls the buyer to arrange delivery or pickup.
- Retrying a failed payment calls step 2 again on the same `order_id`, so it must accept repeat attempts while the order is unpaid.
