/**
 * Concrete {@link PaymentAdapter} implementation backed by Stripe.
 *
 * Supports Stripe Connect via the `connectedAccountId` option on each call —
 * when supplied, Stripe SDK requests are made on behalf of that connected
 * account (`{ stripeAccount }` request option), which routes the funds and
 * the resulting PaymentIntent / Customer / Refund to that account.
 *
 * The `stripe` package is a **peer dependency** of `@thebookingkit/server`.
 * Consumers that don't use this adapter don't need it installed.
 *
 * @example
 * ```ts
 * import Stripe from "stripe";
 * import { StripePaymentAdapter } from "@thebookingkit/server";
 *
 * const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
 * const adapter = new StripePaymentAdapter({
 *   stripe,
 *   webhookSecret: process.env.STRIPE_WEBHOOK_SECRET!,
 *   platformReturnUrl: "https://example.com/connect/return",
 *   platformRefreshUrl: "https://example.com/connect/refresh",
 * });
 * ```
 */

import type {
  PaymentAdapter,
  CreatePaymentIntentOptions,
  CreatePaymentIntentResult,
  CreateSetupIntentOptions,
  CreateSetupIntentResult,
  CaptureResult,
  RefundResult,
} from "./payment-adapter.js";

/**
 * Minimal structural type for the Stripe SDK we depend on. Avoids forcing
 * consumers to install `@types/stripe` if they don't use this adapter.
 *
 * The actual Stripe SDK satisfies this shape; pass `new Stripe(...)` directly.
 */
export interface StripeLike {
  paymentIntents: {
    create(
      params: object,
      options?: { stripeAccount?: string; idempotencyKey?: string },
    ): Promise<{ id: string; client_secret: string | null; status: string }>;
    capture(
      id: string,
      params?: object,
      options?: { stripeAccount?: string },
    ): Promise<{ id: string; status: string }>;
    cancel(
      id: string,
      params?: object,
      options?: { stripeAccount?: string },
    ): Promise<{ id: string; status: string }>;
  };
  setupIntents: {
    create(
      params: object,
      options?: { stripeAccount?: string },
    ): Promise<{ id: string; client_secret: string | null }>;
  };
  refunds: {
    create(
      params: object,
      options?: { stripeAccount?: string; idempotencyKey?: string },
    ): Promise<{ id: string; amount: number; status: string | null }>;
  };
  accounts: {
    create(
      params: object,
    ): Promise<{ id: string }>;
    del(id: string): Promise<{ id: string; deleted: boolean }>;
  };
  accountLinks: {
    create(
      params: object,
    ): Promise<{ url: string }>;
  };
}

export interface StripePaymentAdapterOptions {
  /** Stripe SDK instance (e.g. `new Stripe(secretKey)`) */
  stripe: StripeLike;
  /** Webhook signing secret used by the webhook handler */
  webhookSecret?: string;
  /**
   * URL Stripe redirects to after Connect onboarding completes.
   * Required if you call {@link StripePaymentAdapter.createConnectOnboardingUrl}.
   */
  platformReturnUrl?: string;
  /**
   * URL Stripe redirects to if the onboarding link expires before completion.
   * Required if you call {@link StripePaymentAdapter.createConnectOnboardingUrl}.
   */
  platformRefreshUrl?: string;
  /**
   * Default country for Connect Express accounts. Used only by
   * {@link StripePaymentAdapter.createConnectOnboardingUrl} when creating a
   * fresh account on demand. Defaults to "US".
   */
  defaultCountry?: string;
}

const KNOWN_STATUSES = new Set([
  "requires_payment_method",
  "requires_confirmation",
  "requires_action",
  "requires_capture",
  "processing",
  "succeeded",
  "canceled",
]);

function normalizeIntentStatus(
  status: string,
): CreatePaymentIntentResult["status"] {
  if (KNOWN_STATUSES.has(status)) {
    return status as CreatePaymentIntentResult["status"];
  }
  // Legacy/unknown statuses (e.g. `requires_source`) fall back to `processing`.
  return "processing";
}

/**
 * Stripe refunds can also be `requires_action` (waiting for the customer's
 * bank details) or `canceled` (Stripe documents this as a type of failure).
 */
function normalizeRefundStatus(status: string | null): RefundResult["status"] {
  if (status === "succeeded" || status === "failed") return status;
  return status === "canceled" ? "failed" : "pending";
}

export class StripePaymentAdapter implements PaymentAdapter {
  private readonly stripe: StripeLike;
  private readonly webhookSecret?: string;
  private readonly platformReturnUrl?: string;
  private readonly platformRefreshUrl?: string;
  private readonly defaultCountry: string;

  constructor(opts: StripePaymentAdapterOptions) {
    this.stripe = opts.stripe;
    this.webhookSecret = opts.webhookSecret;
    this.platformReturnUrl = opts.platformReturnUrl;
    this.platformRefreshUrl = opts.platformRefreshUrl;
    this.defaultCountry = opts.defaultCountry ?? "US";
  }

  /** Webhook signing secret (used by `handleStripeWebhook`). */
  getWebhookSecret(): string | undefined {
    return this.webhookSecret;
  }

  async createPaymentIntent(
    options: CreatePaymentIntentOptions,
  ): Promise<CreatePaymentIntentResult> {
    const params: Record<string, unknown> = {
      amount: options.amountCents,
      currency: options.currency.toLowerCase(),
      capture_method: options.captureMethod ?? "automatic",
    };
    if (options.metadata) params.metadata = options.metadata;
    if (options.customerEmail) params.receipt_email = options.customerEmail;
    if (options.customerId) params.customer = options.customerId;
    if (options.setupFutureUsage)
      params.setup_future_usage = options.setupFutureUsage;
    if (options.paymentMethodId) params.payment_method = options.paymentMethodId;
    if (options.offSession !== undefined) params.off_session = options.offSession;
    if (options.confirm !== undefined) params.confirm = options.confirm;
    if (options.confirm && !options.offSession) {
      // Confirming on-session needs a return_url unless redirects are ruled out.
      params.automatic_payment_methods = {
        enabled: true,
        allow_redirects: "never",
      };
    }

    const requestOpts =
      options.connectedAccountId || options.idempotencyKey
        ? {
            ...(options.connectedAccountId
              ? { stripeAccount: options.connectedAccountId }
              : {}),
            ...(options.idempotencyKey
              ? { idempotencyKey: options.idempotencyKey }
              : {}),
          }
        : undefined;

    const intent = await this.stripe.paymentIntents.create(params, requestOpts);

    if (!intent.client_secret) {
      throw new Error(
        `Stripe returned PaymentIntent ${intent.id} without a client_secret`,
      );
    }

    return {
      paymentIntentId: intent.id,
      clientSecret: intent.client_secret,
      status: normalizeIntentStatus(intent.status),
    };
  }

  async createSetupIntent(
    options: CreateSetupIntentOptions,
  ): Promise<CreateSetupIntentResult> {
    const params: Record<string, unknown> = { usage: "off_session" };
    if (options.metadata) params.metadata = options.metadata;
    // SetupIntents have no receipt_email; sending it is a 400.
    if (options.customerId) params.customer = options.customerId;

    const requestOpts = options.connectedAccountId
      ? { stripeAccount: options.connectedAccountId }
      : undefined;

    const intent = await this.stripe.setupIntents.create(params, requestOpts);

    if (!intent.client_secret) {
      throw new Error(
        `Stripe returned SetupIntent ${intent.id} without a client_secret`,
      );
    }

    return {
      setupIntentId: intent.id,
      clientSecret: intent.client_secret,
    };
  }

  async capturePaymentIntent(
    paymentIntentId: string,
    amountCents?: number,
    connectedAccountId?: string,
  ): Promise<CaptureResult> {
    const params: Record<string, unknown> = {};
    if (typeof amountCents === "number") {
      params.amount_to_capture = amountCents;
    }
    const requestOpts = connectedAccountId
      ? { stripeAccount: connectedAccountId }
      : undefined;
    const intent = await this.stripe.paymentIntents.capture(
      paymentIntentId,
      params,
      requestOpts,
    );
    return {
      captured: intent.status === "succeeded",
      paymentIntentId: intent.id,
    };
  }

  async cancelPaymentIntent(
    paymentIntentId: string,
    connectedAccountId?: string,
  ): Promise<void> {
    const requestOpts = connectedAccountId
      ? { stripeAccount: connectedAccountId }
      : undefined;
    // stripe-node ≥ 22 never reads options from the params slot: pass both.
    await this.stripe.paymentIntents.cancel(paymentIntentId, undefined, requestOpts);
  }

  async refund(
    paymentIntentId: string,
    amountCents?: number,
    connectedAccountId?: string,
    idempotencyKey?: string,
  ): Promise<RefundResult> {
    const params: Record<string, unknown> = {
      payment_intent: paymentIntentId,
    };
    if (typeof amountCents === "number") {
      params.amount = amountCents;
    }
    const requestOpts =
      connectedAccountId || idempotencyKey
        ? {
            ...(connectedAccountId ? { stripeAccount: connectedAccountId } : {}),
            ...(idempotencyKey ? { idempotencyKey } : {}),
          }
        : undefined;
    const refund = await this.stripe.refunds.create(params, requestOpts);
    return {
      refundId: refund.id,
      amountCents: refund.amount,
      status: normalizeRefundStatus(refund.status),
    };
  }

  /**
   * Create a Connect Express account and return its ID.
   *
   * Store the ID on the provider before sending them to
   * {@link createConnectOnboardingUrl}: the onboarding URL does not reveal
   * it, and Stripe does not append it to the return URL.
   *
   * @returns The new account ID (`acct_...`)
   */
  async createConnectAccount(): Promise<string> {
    const account = await this.stripe.accounts.create({
      type: "express",
      country: this.defaultCountry,
      capabilities: {
        card_payments: { requested: true },
        transfers: { requested: true },
      },
    });
    return account.id;
  }

  async createConnectOnboardingUrl(options: {
    returnUrl: string;
    refreshUrl: string;
    connectedAccountId?: string;
  }): Promise<string> {
    const accountId =
      options.connectedAccountId ?? (await this.createConnectAccount());

    const link = await this.stripe.accountLinks.create({
      account: accountId,
      return_url: options.returnUrl ?? this.platformReturnUrl,
      refresh_url: options.refreshUrl ?? this.platformRefreshUrl,
      type: "account_onboarding",
    });

    return link.url;
  }

  async disconnectAccount(connectedAccountId: string): Promise<void> {
    await this.stripe.accounts.del(connectedAccountId);
  }
}
