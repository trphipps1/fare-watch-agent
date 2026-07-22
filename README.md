# Fare Watch Agent

This is a small reference implementation of a fare watch agent pattern.

It watches one route, records fare history, and requests human approval when an offer falls under the target price. It never books automatically. A booking can happen only after a separate `approve <id>` command writes an approval token.

Published by [Levelfare](https://www.levelfare.com), the travel site built agent-first. The companion guide, [Build an AI agent that watches fares and books at your price](https://www.levelfare.com/guides/ai-agent-watches-fares-books-at-your-price/), explains the pattern, the state machine, and why the human approval step is the product. Levelfare's commitments to AI agents are stated on [the agents page](https://www.levelfare.com/agents/). MIT licensed; copy freely.

## What It Demonstrates

- A provider interface for fare search and order creation.
- A deterministic offline mock provider for demos and tests.
- A Duffel provider that is only active when `DUFFEL_API_KEY` is set.
- A watch state machine: `WATCHING`, `PENDING_APPROVAL`, `BOOKED`, `EXPIRED`.
- File backed approval requests under `approvals/`.
- Guardrails for spend caps, refundable fares, approval tokens, idempotency keys, and one booking per run.

## Safety Model

The important part of this example is the approval boundary.

When the watched fare crosses the target price, the program writes a JSON file like `approvals/pending-<id>.json`. That file contains the full offer, the price history, and a readable summary. The watch loop waits after that. It does not call `createOrder`.

To book, a human or trusted approval system must run:

```sh
npm run build
node dist/src/cli.js approve <id>
node dist/src/cli.js watch
```

The guardrails enforce:

- `targetAmount` must be between 50 and 20000.
- The offer currency must match the configured currency.
- The offer must not be expired.
- The offer must be refundable unless `allowNonRefundable` is true.
- `createOrder` requires an approval token.
- Order creation uses the approval token as the idempotency key.
- Each watch process can create at most one booking.

Duffel live keys are blocked by default. Test keys are detected by the `duffel_test` prefix. To use a live key, you must set `FARE_WATCH_ALLOW_LIVE=1`.

## Quickstart

From this directory:

```sh
npm install
npm test
npm run demo
```

The demo uses `fare-watch.config.json`, the mock provider, and a short polling interval. The mock price drift is deterministic and should create a pending approval within about 15 seconds.

In another terminal, inspect status:

```sh
node dist/src/cli.js status
```

Approve or deny the pending request:

```sh
node dist/src/cli.js approve <id>
node dist/src/cli.js deny <id>
```

After approval, run `watch` again to let the state machine create the order:

```sh
node dist/src/cli.js watch
```

## Duffel Test Mode

Set the provider to `duffel` in `fare-watch.config.json`, then provide a Duffel test key:

```sh
export DUFFEL_API_KEY=duffel_test_your_key
npm run build
node dist/src/cli.js watch
```

The Duffel adapter uses:

- `POST /air/offer_requests`
- `GET /air/offers`
- `POST /air/orders`
- `Duffel-Version` header
- `Authorization: Bearer $DUFFEL_API_KEY`

The order example intentionally omits payment setup because that is account specific. Treat the Duffel provider as a clear integration sketch that uses real endpoint shapes, not as a drop in production booking client.

## Using This From An AI Agent

The commands map cleanly onto agent tools. A tool can call `watch` to start or continue monitoring, `status` to inspect state, and `approve <id>` or `deny <id>` to record the human decision.

The approval step is deliberately out of band. An AI agent can find a good fare and prepare the approval request, but a separate human action is required before booking. That boundary is the main safety property this example is meant to show.
