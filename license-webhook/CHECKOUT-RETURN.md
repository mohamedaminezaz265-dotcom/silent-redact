# Checkout return

1. Import the repository into Vercel with the project root set to the repository root. Use the Vite preset, `npm run build` as the build command, and `dist` as the output directory. The build emits `checkout-success.html` and its assets. No rewrite is required. The return URL is `https://<your-vercel-domain>/checkout-success.html?status=success`.
2. Set `VITE_CHECKOUT_SUCCESS_URL` to that URL in the extension build environment, then rebuild and distribute the extension. You can also set it in Vercel’s project environment for its build. The Options page watches for a visit to that origin and path with `status=success` during the hour after checkout starts. It focuses the existing settings tab and refreshes billing. Checkout opens a settings tab in the background if one is needed.
3. In Paddle, verify **Checkout → Checkout settings → Default payment link** points to your approved HTTPS checkout launcher. The launcher must initialize Paddle.js with the same success URL. The transaction payment link returned by the Worker opens that launcher with the transaction ID.

For an existing Paddle.js launcher, set `checkout.settings.successUrl` in `Paddle.Initialize()` or `settings.successUrl` in `Paddle.Checkout.open()`. For example, include this setting in the launcher’s initialization:

```js
checkout: {
  settings: {
    successUrl: "https://your-site.example/checkout-success.html?status=success"
  }
}
```

The Worker creates a transaction and returns Paddle’s checkout link. Paddle’s transaction `checkout.url` selects the launcher URL. The success redirect is configured in Paddle.js. Verify the setting in the launcher used by the Dashboard’s default payment link.

The hosted confirmation page can request a return by updating its URL. Chrome’s extension settings tab handles that request while the checkout marker is pending. If the extension or settings tab is unavailable, the page shows instructions for opening settings from Chrome’s extensions menu. The extension page version of the confirmation page can open or focus settings directly.

The current Worker uses Paddle’s sandbox transaction endpoint. Confirm the environment and price match your intended deployment before accepting live payments.

References

- [Paddle checkout success](https://developer.paddle.com/build/checkout/handle-success-post-checkout/)
- [Pass a transaction to a checkout](https://developer.paddle.com/build/transactions/pass-transaction-checkout/)
