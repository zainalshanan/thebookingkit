# @thebookingkit/server

Auth, webhooks, API keys, workflows, and adapter interfaces for booking system backends.

[![npm version](https://img.shields.io/npm/v/@thebookingkit/server)](https://www.npmjs.com/package/@thebookingkit/server)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue)](https://www.typescriptlang.org/)

Part of [The Booking Kit](https://docs.thebookingkit.dev) — The Headless Booking Primitive.

## Install

```bash
npm install @thebookingkit/server
```

## Quick Start

```ts
import {
  withAuth,
  signWebhookPayload,
  verifyWebhookSignature,
  type AuthAdapter,
} from "@thebookingkit/server";

// Connect your auth provider
const authAdapter: AuthAdapter = {
  async getCurrentUser(request) {
    return null; // look up the session here, return { id, email, role? }
  },
  async getSession(request) {
    return null;
  },
  async verifyToken(token) {
    return null; // for "Authorization: Bearer ..." requests
  },
};

// Protect a route with auth middleware
export const GET = withAuth(authAdapter, async (req) => {
  return Response.json({ userId: req.user.id }); // req.user is a typed AuthUser
});

// Sign and verify webhook payloads
const body = JSON.stringify({ bookingId: "bk_1" });
const secret = process.env.WEBHOOK_SECRET!;
const timestamp = Math.floor(Date.now() / 1000);

const signature = signWebhookPayload(body, secret, timestamp);
const { valid } = verifyWebhookSignature(body, signature, timestamp, secret);
```

## Key Features

- **Auth Middleware** — `withAuth`, ownership assertions, and an `AuthAdapter` interface you implement for your auth provider
- **Webhooks** — HMAC-SHA256 signing/verification, retry with exponential backoff, subscription matching
- **API Key Management** — Generation, hashing, verification, scopes, expiration, rate limiting
- **Booking Tokens** — Secure token generation and verification for confirmation/cancellation links
- **Workflows** — Trigger-based automation with conditions, template variables, and action routing
- **Notifications** — Email templates (confirmation, reminder, cancellation, reschedule) and calendar sync
- **Multi-Tenancy** — Role-based permissions, settings inheritance (org > provider > event type), tenant scoping
- **Serialization Retry** — `withSerializableRetry` retries a transaction after a conflict. Your callback opens the transaction, with `SERIALIZABLE` isolation
- **Adapter Interfaces** — `EmailAdapter`, `CalendarAdapter`, `JobAdapter`, `StorageAdapter`, `SmsAdapter`, and `PaymentAdapter`, which you implement for your services. `StripePaymentAdapter` is the only one built in
- **Stripe Deposits** — `initiateDeposit`/`refundDeposit` orchestration helpers and a `handleStripeWebhook` handler with signature verification and idempotency on `event.id`

## Documentation

[**Full Documentation**](https://docs.thebookingkit.dev/features/webhooks/)

## License

MIT
