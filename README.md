# Silent Redact

**Silent Redact** is a local-first Chrome extension (Manifest V3) that detects and masks sensitive data in AI chat workflows **before** you hit send. Masking and response rehydration run entirely in your browser—original values and session-vault mappings are never sent to Silent Redact servers.

> **Status:** `v0.1.0` — Chrome Web Store release coming soon.

## Features

- **Local-First Masking:** Replaces sensitive text with typed placeholders directly in the composer before submission.
- **Zero-Egress Session Vault:** Original values stay in volatile browser memory (RAM) and are cleared when the session ends, the tab reloads, or the conversation changes.
- **Response Rehydration:** Restores placeholders back to original values locally when supported.
- **Offline Pro Licensing:** Verifies Pro licenses offline using a pinned Ed25519 public key—no Silent Redact account required.

## Protection Plans

- **Free:** Core local masking and response restoration for contact details (emails, phone numbers) and common identity patterns.
- **Pro (7-Day Free Trial):** Full protection including Luhn-checked payment cards, supported API keys, private keys, secret patterns, and custom local glossary terms. Requires a valid signed Ed25519 license.

*Detection is pattern-based and not exhaustive. Review the in-extension coverage notes before relying on it for specific formats.*

## Supported AI Web Chats

ChatGPT • Claude • Gemini • Perplexity • Microsoft Copilot • DeepSeek • Poe • Mistral Le Chat • Grok

## Development

Requires Node.js and Chrome 116 or later.

```sh
npm install
npm run typecheck
npm run build
npm test
