# Silent Redact Privacy

Silent Redact is designed to process sensitive content locally in the browser.

## Prompt and response handling

Detection, masking, and response rehydration run in the extension. Before submission, detected values are replaced with typed placeholders. The sanitized prompt, including placeholders, is sent to the AI provider selected by the user. Original sensitive values and the mapping between originals and placeholders remain in a volatile session vault in browser memory; the vault is cleared when its session ends, the tab reloads, or the conversation changes according to the extension's session rules. The vault is not sent to Silent Redact servers.

## Local settings and glossary

Protection settings and any custom glossary are stored in local browser storage on the device. A signed Pro license may also be stored locally and is verified offline using the pinned Ed25519 public key. The extension does not need a Silent Redact account or network connection for local Free protection or license verification.

## Activity history

Optional activity history is stored locally for up to seven days. It contains metadata such as category, count, action, and coverage status—not prompt text, original values, vault mappings, filenames, or URLs. Users can disable or clear this history in Options.

## Egress

The extension does not send raw prompts, original detected values, vault mappings, files, or reconstructed responses to a Silent Redact backend. The content the user chooses to submit is sent to the selected AI provider after local masking. If protection is paused or a site is unsupported, the extension displays its protection status; users should not treat an unprotected workflow as covered.

The optional `license-webhook/` service receives payment-provider webhooks and sends signed license keys to customer email addresses. It is separate from extension runtime processing; its deployment requires the operator's own Lemon Squeezy, signing, and Resend credentials.

## Contact & Refunds

For privacy questions, support, or refund requests, contact **mohamedaminezaz265@gmail.com**.
Payments and subscription billing are handled by **Lemon Squeezy** as our Merchant of Record.
