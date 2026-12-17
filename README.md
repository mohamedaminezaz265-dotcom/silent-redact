# Silent Redact

Silent Redact is a local-first Chrome extension that detects and masks sensitive text in supported AI chat workflows before submission. Masking and response rehydration run in the browser. Sanitized prompts are sent to the selected AI provider; original values and session-vault mappings are not sent to Silent Redact servers.

## Protection tiers

- **Free:** L1 contact data (such as email and phone) and L2 identity/health matches, with local masking and response restoration.
- **Pro:** L3 Luhn-checked payment cards and L4 supported API keys, private keys, secret patterns, and local glossary terms. Pro requires a valid signed Ed25519 license.

Detection is pattern-based and not exhaustive. Review the in-extension coverage notes before relying on it for a specific format.

## Supported web AI agents

ChatGPT, Claude, Gemini, Perplexity, Microsoft Copilot, DeepSeek, Poe, Mistral Le Chat, and Grok.

## Development

Requires Node.js and Chrome 116 or later.

```sh
npm install
npm run typecheck
npm run build
npm test
```

The Chrome extension icon PNGs (16, 32, 48, and 128 px) are included in `icons/`; builds copy them to `dist/icons/`. The separate `license-webhook/` folder contains the optional Cloudflare license-delivery Worker and is not part of the extension build.

See [PRIVACY.md](PRIVACY.md) for the local-first data handling summary.
