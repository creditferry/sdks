# CreditFerry SDKs

Official client SDKs for [CreditFerry](https://creditferry.dev) — a credit wallet and ledger API for AI and usage-based apps, with built-in Stripe, Apple App Store, and Google Play webhook fulfillment.

## Available SDKs

| Language | Directory | Package | Runtime | Docs |
| --- | --- | --- | --- | --- |
| **Python** | [`python/`](./python) | [`creditferry` on PyPI](https://pypi.org/project/creditferry/) | Python 3.12+ (`httpx` + Pydantic v2) | [Python README](./python/README.md) |
| **TypeScript / Node.js** | [`typescript/`](./typescript) | Zero-dependency ESM (`creditferry`) | Node.js 20+, Bun, Deno, Web `fetch` | [TypeScript README](./typescript/README.md) |

## Quick Install

### Python

```bash
pip install creditferry
```

### TypeScript / Node.js

```bash
npm install https://github.com/creditferry/sdks/releases/download/typescript-v0.1.0/creditferry-0.1.0.tgz
```

Or build from source:

```bash
cd typescript
npm ci
npm run build
```

## Documentation & Links

- **Developer Docs:** https://creditferry.dev/docs
- **Website & Console:** https://creditferry.dev
- **Issues:** https://github.com/creditferry/sdks/issues
- **Support:** support@creditferry.dev

## Running Tests Locally

### Python

```bash
cd python
pip install -e . -r requirements-dev.txt
ruff check .
pytest
```

### TypeScript

```bash
cd typescript
npm ci
npm run typecheck
npm test
```

## License

MIT — see [LICENSE](./LICENSE).
