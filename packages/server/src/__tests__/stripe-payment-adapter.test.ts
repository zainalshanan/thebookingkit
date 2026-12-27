import { describe, it, expect, vi } from "vitest";
import { StripePaymentAdapter, type StripeLike } from "../adapters/stripe-payment-adapter.js";
import { initiateDeposit, refundDeposit } from "../deposit-flow.js";

function makeStripeMock(): StripeLike & {
  paymentIntents: {
    create: ReturnType<typeof vi.fn>;
    capture: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  };
  setupIntents: { create: ReturnType<typeof vi.fn> };
  refunds: { create: ReturnType<typeof vi.fn> };
  accounts: { create: ReturnType<typeof vi.fn>; del: ReturnType<typeof vi.fn> };
  accountLinks: { create: ReturnType<typeof vi.fn> };
} {
  return {
    paymentIntents: {
      create: vi.fn().mockResolvedValue({
        id: "pi_test_123",
        client_secret: "pi_test_123_secret",
        status: "requires_payment_method",
      }),
      capture: vi.fn().mockResolvedValue({ id: "pi_test_123", status: "succeeded" }),
      cancel: vi.fn().mockResolvedValue({ id: "pi_test_123", status: "canceled" }),
    },
    setupIntents: {
      create: vi.fn().mockResolvedValue({ id: "seti_1", client_secret: "seti_1_secret" }),
    },
    refunds: {
      create: vi.fn().mockResolvedValue({ id: "re_1", amount: 2500, status: "succeeded" }),
    },
    accounts: {
      create: vi.fn().mockResolvedValue({ id: "acct_new" }),
      del: vi.fn().mockResolvedValue({ id: "acct_new", deleted: true }),
    },
    accountLinks: {
      create: vi.fn().mockResolvedValue({ url: "https://connect.stripe.com/setup/acct_new/onboarding" }),
    },
  };
}

describe("StripePaymentAdapter", () => {
  it("creates a PaymentIntent with the requested amount and currency", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });

    const result = await adapter.createPaymentIntent({
      amountCents: 2500,
      currency: "USD",
    });

    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 2500,
        currency: "usd",
        capture_method: "automatic",
      }),
      undefined,
    );
    expect(result.paymentIntentId).toBe("pi_test_123");
    expect(result.clientSecret).toBe("pi_test_123_secret");
  });

  it("routes Connect calls via stripeAccount request option", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });

    await adapter.createPaymentIntent({
      amountCents: 5000,
      currency: "USD",
      connectedAccountId: "acct_provider_42",
    });

    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
      expect.any(Object),
      { stripeAccount: "acct_provider_42" },
    );
  });

  it("uses manual capture when requested (no-show holds)", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });

    await adapter.createPaymentIntent({
      amountCents: 1000,
      currency: "USD",
      captureMethod: "manual",
    });

    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({ capture_method: "manual" }),
      undefined,
    );
  });

  it("threads connectedAccountId through capture/cancel/refund", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });

    await adapter.capturePaymentIntent("pi_x", 500, "acct_1");
    await adapter.cancelPaymentIntent("pi_x", "acct_1");
    await adapter.refund("pi_x", 250, "acct_1");

    expect(stripe.paymentIntents.capture).toHaveBeenCalledWith(
      "pi_x",
      { amount_to_capture: 500 },
      { stripeAccount: "acct_1" },
    );
    expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith("pi_x", undefined, {
      stripeAccount: "acct_1",
    });
    expect(stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: "pi_x", amount: 250 },
      { stripeAccount: "acct_1" },
    );
  });

  it("passes card-on-file params through (customer + setup_future_usage)", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });

    await adapter.createPaymentIntent({
      amountCents: 7500,
      currency: "AUD",
      customerId: "cus_1",
      setupFutureUsage: "off_session",
    });

    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 7500,
        currency: "aud",
        customer: "cus_1",
        setup_future_usage: "off_session",
      }),
      undefined,
    );
  });

  it("supports merchant-initiated off-session charges with a saved card", async () => {
    const stripe = makeStripeMock();
    stripe.paymentIntents.create = vi.fn().mockResolvedValue({
      id: "pi_fee",
      client_secret: "pi_fee_secret",
      status: "succeeded",
    });
    const adapter = new StripePaymentAdapter({ stripe });

    const result = await adapter.createPaymentIntent({
      amountCents: 17000,
      currency: "AUD",
      customerId: "cus_1",
      paymentMethodId: "pm_saved",
      offSession: true,
      confirm: true,
    });

    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: "cus_1",
        payment_method: "pm_saved",
        off_session: true,
        confirm: true,
      }),
      undefined,
    );
    expect(result.status).toBe("succeeded");
  });

  it("forwards an idempotency key (with and without Connect)", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });

    await adapter.createPaymentIntent({
      amountCents: 7500,
      currency: "AUD",
      idempotencyKey: "deposit:bk_1",
    });
    expect(stripe.paymentIntents.create).toHaveBeenLastCalledWith(
      expect.any(Object),
      { idempotencyKey: "deposit:bk_1" },
    );

    await adapter.createPaymentIntent({
      amountCents: 7500,
      currency: "AUD",
      connectedAccountId: "acct_1",
      idempotencyKey: "deposit:bk_2",
    });
    expect(stripe.paymentIntents.create).toHaveBeenLastCalledWith(
      expect.any(Object),
      { stripeAccount: "acct_1", idempotencyKey: "deposit:bk_2" },
    );
  });

  it("reports requires_capture unmapped (authorized manual-capture intent)", async () => {
    const stripe = makeStripeMock();
    stripe.paymentIntents.create = vi.fn().mockResolvedValue({
      id: "pi_hold",
      client_secret: "pi_hold_secret",
      status: "requires_capture",
    });
    const adapter = new StripePaymentAdapter({ stripe });

    const result = await adapter.createPaymentIntent({
      amountCents: 7500,
      currency: "AUD",
      captureMethod: "manual",
    });

    expect(result.status).toBe("requires_capture");
  });

  it("attaches setup intents to the given customer", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });

    await adapter.createSetupIntent({ customerId: "cus_1" });

    expect(stripe.setupIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({ usage: "off_session", customer: "cus_1" }),
      undefined,
    );
  });

  it("creates a fresh Connect account when no connectedAccountId is supplied for onboarding", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({
      stripe,
      defaultCountry: "GB",
    });

    const url = await adapter.createConnectOnboardingUrl({
      returnUrl: "https://x/return",
      refreshUrl: "https://x/refresh",
    });

    expect(stripe.accounts.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: "express", country: "GB" }),
    );
    expect(url).toContain("connect.stripe.com");
  });
});

describe("initiateDeposit", () => {
  it("short-circuits when no deposit is configured", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });

    const result = await initiateDeposit(adapter, {
      bookingId: "bk_1",
      deposit: {},
      priceCents: 10000,
      currency: "USD",
    });

    expect(result.required).toBe(false);
    expect(result.amountCents).toBe(0);
    expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
  });

  it("creates a deposit PaymentIntent with bookingId metadata", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });

    const result = await initiateDeposit(adapter, {
      bookingId: "bk_42",
      deposit: { depositPercentage: 25 },
      priceCents: 10000,
      currency: "USD",
      connectedAccountId: "acct_provider",
    });

    expect(result.required).toBe(true);
    expect(result.amountCents).toBe(2500);
    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 2500,
        capture_method: "automatic",
        metadata: expect.objectContaining({
          bookingId: "bk_42",
          paymentType: "deposit",
        }),
      }),
      { stripeAccount: "acct_provider" },
    );
  });

  it("supports authorize-only deposits with card-on-file (short-notice approval flow)", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });

    await initiateDeposit(adapter, {
      bookingId: "bk_72h",
      deposit: { depositCents: 7500 },
      priceCents: 17000,
      currency: "AUD",
      captureMethod: "manual",
      customerId: "cus_1",
      setupFutureUsage: "off_session",
      idempotencyKey: "deposit:bk_72h",
    });

    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 7500,
        capture_method: "manual",
        customer: "cus_1",
        setup_future_usage: "off_session",
        metadata: expect.objectContaining({ bookingId: "bk_72h" }),
      }),
      { idempotencyKey: "deposit:bk_72h" },
    );
  });
});

describe("refundDeposit", () => {
  it("issues a partial refund when policy retains a fee", async () => {
    const stripe = makeStripeMock();
    stripe.refunds.create = vi
      .fn()
      .mockResolvedValue({ id: "re_2", amount: 1250, status: "succeeded" });
    const adapter = new StripePaymentAdapter({ stripe });

    // 50% fee tier kicks in 10h before
    const bookingStart = new Date("2026-03-15T14:00:00Z");
    const cancelledAt = new Date("2026-03-15T04:00:00Z");

    const result = await refundDeposit(adapter, {
      paymentIntentId: "pi_dep_1",
      originalAmountCents: 2500,
      bookingStartsAt: bookingStart,
      cancelledAt,
      policy: [
        { hoursBefore: 24, feePercentage: 0 },
        { hoursBefore: 2, feePercentage: 50 },
        { hoursBefore: 0, feePercentage: 100 },
      ],
      connectedAccountId: "acct_provider",
    });

    expect(result.refundAmountCents).toBe(1250);
    expect(result.feeCents).toBe(1250);
    expect(stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: "pi_dep_1", amount: 1250 },
      { stripeAccount: "acct_provider", idempotencyKey: `refund-deposit:pi_dep_1:${bookingStart.getTime()}` },
    );
  });

  it("skips the Stripe call when refund is zero", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });

    const bookingStart = new Date("2026-03-15T14:00:00Z");
    const cancelledAt = new Date("2026-03-15T13:30:00Z");

    const result = await refundDeposit(adapter, {
      paymentIntentId: "pi_dep_1",
      originalAmountCents: 2500,
      bookingStartsAt: bookingStart,
      cancelledAt,
      policy: [{ hoursBefore: 0, feePercentage: 100 }],
    });

    expect(result.refundAmountCents).toBe(0);
    expect(result.feeCents).toBe(2500);
    expect(stripe.refunds.create).not.toHaveBeenCalled();
  });
});

describe("StripePaymentAdapter — refunds and Connect", () => {
  it("rules out redirect methods when confirming on-session without a return_url", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });
    const charge = {
      amountCents: 1000,
      currency: "USD",
      customerId: "cus_1",
      paymentMethodId: "pm_1",
      confirm: true,
    };

    // Stripe rejects confirmation without a return_url unless the payment is
    // off-session or redirect-based methods are disabled.
    await adapter.createPaymentIntent(charge);
    expect(stripe.paymentIntents.create.mock.calls[0][0]).toMatchObject({
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
    });

    await adapter.createPaymentIntent({ ...charge, offSession: true });
    expect(stripe.paymentIntents.create.mock.calls[1][0]).not.toHaveProperty(
      "automatic_payment_methods",
    );
  });

  it("forwards an idempotency key to refunds.create", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe });

    await adapter.refund("pi_x", 250, undefined, "refund:bk_1");

    expect(stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: "pi_x", amount: 250 },
      { idempotencyKey: "refund:bk_1" },
    );
  });

  it.each([
    ["succeeded", "succeeded"],
    ["pending", "pending"],
    ["requires_action", "pending"],
    [null, "pending"],
    ["failed", "failed"],
    ["canceled", "failed"],
  ])("maps Stripe refund status %s to %s", async (stripeStatus, expected) => {
    const stripe = makeStripeMock();
    stripe.refunds.create = vi
      .fn()
      .mockResolvedValue({ id: "re_1", amount: 100, status: stripeStatus });
    const adapter = new StripePaymentAdapter({ stripe });

    expect((await adapter.refund("pi_x")).status).toBe(expected);
  });

  it("createConnectAccount returns the new account ID so it can be stored", async () => {
    const stripe = makeStripeMock();
    const adapter = new StripePaymentAdapter({ stripe, defaultCountry: "GB" });

    const accountId = await adapter.createConnectAccount();
    await adapter.createConnectOnboardingUrl({
      returnUrl: "https://x/return",
      refreshUrl: "https://x/refresh",
      connectedAccountId: accountId,
    });

    expect(accountId).toBe("acct_new");
    expect(stripe.accounts.create).toHaveBeenCalledTimes(1);
    expect(stripe.accountLinks.create).toHaveBeenCalledWith(
      expect.objectContaining({ account: "acct_new" }),
    );
  });
});

describe("refundDeposit — retries and holds", () => {
  const start = new Date("2026-03-15T14:00:00Z");
  const policy = [
    { hoursBefore: 24, feePercentage: 0 },
    { hoursBefore: 2, feePercentage: 50 },
    { hoursBefore: 0, feePercentage: 100 },
  ];
  const at = (hoursBefore: number) =>
    new Date(start.getTime() - hoursBefore * 3_600_000);

  /** Stripe mock that applies the documented v1 idempotency rules. */
  function refundLedger() {
    const stripe = makeStripeMock();
    const seen = new Map<string, { params: string; refund: object }>();
    const ledger = { refunded: 0 };
    stripe.refunds.create = vi.fn(
      async (params: { amount: number }, opts?: { idempotencyKey?: string }) => {
        const key = opts?.idempotencyKey;
        const prior = key ? seen.get(key) : undefined;
        if (prior) {
          if (prior.params !== JSON.stringify(params)) {
            throw new Error("idempotency_error");
          }
          return prior.refund;
        }
        ledger.refunded += params.amount;
        const refund = { id: "re_1", amount: params.amount, status: "succeeded" };
        if (key) seen.set(key, { params: JSON.stringify(params), refund });
        return refund;
      },
    ) as never;
    return { adapter: new StripePaymentAdapter({ stripe }), ledger };
  }

  it("does not refund twice when the cancellation handler is retried", async () => {
    const { adapter, ledger } = refundLedger();
    const input = {
      paymentIntentId: "pi_dep",
      originalAmountCents: 2500,
      bookingStartsAt: start,
      cancelledAt: at(10),
      policy,
    };

    await refundDeposit(adapter, input);
    await refundDeposit(adapter, input);

    expect(ledger.refunded).toBe(1250);
  });

  it("refunds each booking of a payment that covers several", async () => {
    const { adapter, ledger } = refundLedger();
    const input = { paymentIntentId: "pi_series", originalAmountCents: 2500, cancelledAt: at(10), policy };
    const nextWeek = new Date(start.getTime() + 7 * 24 * 3_600_000);

    // Two sessions of a series, then two seats of the same session
    await refundDeposit(adapter, { ...input, bookingStartsAt: start });
    await refundDeposit(adapter, { ...input, bookingStartsAt: nextWeek, cancelledAt: new Date(nextWeek.getTime() - 10 * 3_600_000) });
    expect(ledger.refunded).toBe(2500);

    for (const bookingId of ["seat-1", "seat-2", "seat-2"]) {
      await refundDeposit(adapter, { ...input, bookingStartsAt: start, bookingId });
    }
    expect(ledger.refunded).toBe(5000);
  });

  it("does not refund twice when the retry falls into another policy tier", async () => {
    const { adapter, ledger } = refundLedger();
    const input = {
      paymentIntentId: "pi_dep",
      originalAmountCents: 2500,
      bookingStartsAt: start,
      policy: [
        { hoursBefore: 24, feePercentage: 50 },
        { hoursBefore: 0, feePercentage: 75 },
      ],
    };

    await refundDeposit(adapter, { ...input, cancelledAt: at(24.01) });
    await expect(
      refundDeposit(adapter, { ...input, cancelledAt: at(23.99) }),
    ).rejects.toThrow("idempotency_error");

    expect(ledger.refunded).toBe(1250);
  });

  it.each([
    [48, 0, 2500],
    [10, 1250, 1250],
    [1, 2500, 0],
  ])(
    "settles an uncaptured hold %d h before start: fee %d, released %d",
    async (hours, feeCents, releasedCents) => {
      const stripe = makeStripeMock();
      const adapter = new StripePaymentAdapter({ stripe });

      const result = await refundDeposit(adapter, {
        paymentIntentId: "pi_hold",
        originalAmountCents: 2500,
        bookingStartsAt: start,
        cancelledAt: at(hours),
        policy,
        connectedAccountId: "acct_1",
        captured: false,
      });

      // Stripe: an intent in requires_capture "can't be refunded directly".
      expect(stripe.refunds.create).not.toHaveBeenCalled();
      if (feeCents === 0) {
        expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith(
          "pi_hold",
          undefined,
          { stripeAccount: "acct_1" },
        );
        expect(stripe.paymentIntents.capture).not.toHaveBeenCalled();
      } else {
        expect(stripe.paymentIntents.capture).toHaveBeenCalledWith(
          "pi_hold",
          { amount_to_capture: feeCents },
          { stripeAccount: "acct_1" },
        );
        expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
      }
      expect(result).toEqual({ refundAmountCents: releasedCents, feeCents });
    },
  );
});
