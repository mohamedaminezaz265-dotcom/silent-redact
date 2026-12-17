# Silent Redact license webhook

Standalone Cloudflare Worker; this directory is not part of the extension's Vite inputs. It verifies Lemon Squeezy's HMAC-SHA256 hex `X-Signature` against the exact raw request bytes. Only signed `order_created` events with `data.attributes.status === "paid"` are issued. The Worker signs the extension's `{ payload, signature }` license envelope; the payload has `product`, `licenseId`, `issuedAt`, `expiresAt`, and `features: ["L3", "L4"]`. Expiration defaults to 365 days after order receipt.

## Secrets and deploy

Generate an Ed25519 PKCS8 PEM keypair offline. The matching raw 32-byte public key must be pinned in `src/shared/license.ts` before issuing licenses; the private key is only installed as a Cloudflare secret. Never put the private key in this repository or the extension build.

From this directory, install Wrangler and set secrets:

```sh
npm install
npx wrangler secret put LEMON_SQUEEZY_WEBHOOK_SECRET
npx wrangler secret put ED25519_PRIVATE_KEY
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put RESEND_FROM_EMAIL
npx wrangler deploy
```

`RESEND_FROM_EMAIL` must be a sender address verified in Resend. Configure the deployed Worker URL and `order_created` event in Lemon Squeezy. Invalid/missing signatures fail closed with 401. Non-paid or unrelated events are acknowledged without issuing a license. Resend failure returns 502 so Lemon Squeezy can retry.
