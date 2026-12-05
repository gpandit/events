# Till

A small standalone till. The till worker taps products on a 4x4 grid of tiles, presses **Collect payment**, and a QR code appears for the customer to scan and pay. A second screen (`/display`) shows the same QR code and the amount to the customer.

It runs on its own: it does **not** need the Hi.Events site, and does not talk to it. Sales are kept in this app's own log (`data/sales.json`).

## Payment gateways

| `TILL_GATEWAY` | Status |
| --- | --- |
| `demo` | Works now. A fake pay page, no money moves. Use it to try the till and train staff. |
| `ziina` | Works now against the Ziina API. Use `ZIINA_TEST_MODE=true` first. |
| `geidea` | **Not built yet.** Geidea's API details are still needed, see below. |

### Geidea

The Geidea adapter is not written. Geidea's developer documentation could not be read when this was built, so nothing about its API (authentication, create-link endpoint, request and response fields, callback format) has been guessed. To finish it, the following Geidea pages are needed:

- the create quick payment link and create payment link pages
- the authentication section
- the callback or webhook notification page
- confirmation of whether the create call returns a payment URL (if Geidea only sends the link to the customer's phone or email, a QR code cannot be made from it)

Geidea's hosted page asks for customer name, email and phone, so `TILL_CUSTOMER_EMAIL` and `TILL_CUSTOMER_PHONE` are already read from the environment and passed to every gateway as the default customer details.

### Ziina and the Hi.Events site

A Ziina account has **one** webhook URL. The till never registers a webhook: it polls Ziina for the status of each payment instead. So running the till does not replace the webhook the Hi.Events site uses.

## Run it

Requires Node 20 or newer.

```bash
cd till
npm install
cp .env.example .env
```

Edit `.env`: set `TILL_PIN`, and a `TILL_SESSION_SECRET` of at least 32 characters (`openssl rand -hex 32`). Then:

```bash
node --env-file=.env server.js
```

Open `http://localhost:3000`, sign in with the PIN, and open **Customer display** on the second screen (it shares the sign-in).

```bash
npm test
```

## Settings

| Variable | Default | Notes |
| --- | --- | --- |
| `TILL_PIN` | required | Shared PIN for staff. Five wrong attempts lock sign-in for 15 minutes per IP. |
| `TILL_SESSION_SECRET` | required | At least 32 characters. Signs the session cookie, separate from the PIN. |
| `TILL_GATEWAY` | required | `demo` or `ziina`. |
| `TILL_PUBLIC_URL` | required | Address customers' phones reach this app on. Used for return pages and the demo pay page. |
| `TILL_BUSINESS_NAME` | `Till` | Shown in the header and on the payment description. |
| `TILL_CURRENCY` | `AED` | Three-letter code. Amounts are in 1/100 units. |
| `TILL_TIMEZONE` | `Asia/Dubai` | Decides which day a sale belongs to in the sales list. |
| `TILL_PAYMENT_EXPIRY_MINUTES` | `10` | How long a QR code stays payable (2 to 120). |
| `TILL_CUSTOMER_NAME` | `Walk-in customer` | Default customer details sent to the gateway. |
| `TILL_CUSTOMER_EMAIL`, `TILL_CUSTOMER_PHONE` | empty | Needed by gateways that insist on them. |
| `ZIINA_API_TOKEN` | required for `ziina` | |
| `ZIINA_TEST_MODE` | `false` | Must be exactly `true` or `false`. |
| `TILL_TRUST_PROXY` | `0` | Number of reverse proxies in front of the app, so lockouts use the real client IP. |
| `PORT` | `3000` | |
| `TILL_DATA_DIR` | `./data` | Where `sales.json` lives. Back it up. |
| `TILL_PRODUCTS_FILE` | `./products.json` | |

Serve it over HTTPS in production (a reverse proxy such as Caddy or nginx). With an `https://` `TILL_PUBLIC_URL` the session cookie is marked `Secure`.

## Products

Edit `products.json`: up to 16 tiles, shown in order, unused slots stay blank.

```json
{
    "tiles": [
        {"id": "coffee", "name": "Coffee", "price": 12},
        {"id": "ticket", "name": "Entry ticket", "price": 50, "image": "/assets/tiles/ticket.jpg", "color": "#1d4ed8"}
    ]
}
```

- `id`: lowercase letters, numbers and dashes. Must be unique.
- `price`: in the till currency, at most two decimals. Pre-filled amounts are just tiles with a price.
- `image` (optional): put files in `public/assets/tiles/` and use `/assets/tiles/<file>`, or use an `https://` address.
- `color` (optional): a dark `#rrggbb` colour for tiles without an image.

Prices always come from this file on the server. The browser only sends product ids and quantities.

## How a payment works

1. **Collect payment** sends the basket. The server prices it, asks the gateway for a payment link, and returns a QR code of that link.
2. The till and the customer display poll the server every couple of seconds. The server asks the gateway for the status (at most every 2 seconds per sale).
3. When the gateway reports the payment, the till shows **Paid** and clears the basket.
4. A background check also runs every 15 seconds. A sale that was cancelled or expired but paid afterwards is picked up for up to an hour after its link expires and shows as paid in **Today's sales**.

Pressing **Cancel payment** only closes the sale in the till. Neither gateway adapter can revoke a link that has already been shown, which is why late payments are tracked.

## Adding a gateway

A gateway is an object with:

- `name`
- `createPayment({sale, customer, description, expiresAt})` returning `{reference, paymentUrl}`
- `getPayment(reference)` returning `{status}` where status is `pending`, `paid`, `failed` or `cancelled`
- optionally `routes(app)` to mount extra HTTP routes

Throw `GatewayError` for anything the gateway rejects. Register it in `src/gateways/index.js` and `src/config.js`.

## Limits

- Not connected to Hi.Events: tickets sold here do not exist in Hi.Events and cannot be checked in there.
- No refunds, receipts or stock counts.
- One shared PIN, one app instance (sales are stored in a local JSON file).
