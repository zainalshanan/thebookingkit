/**
 * Regression tests for the domain-module audit: payments, kiosk, walk-in,
 * seats, routing forms, event types, embed and confirmation mode.
 */
import { describe, it, expect, vi } from "vitest";
import fc from "fast-check";
import {
  computeDepositAmount,
  computePaymentSummary,
  evaluateCancellationFee,
  formatPaymentAmount,
  requiresDeposit,
  validateCancellationPolicy,
  type PaymentRecord,
} from "../payments.js";
import {
  breakBlockToOverride,
  canReschedule,
  resolveKioskProviders,
  resolveKioskSettings,
  validateBreakBlock,
  validateKioskSettings,
  validateReschedule,
  DEFAULT_KIOSK_SETTINGS,
} from "../kiosk.js";
import {
  estimateWaitTime,
  findNextAvailableGap,
  recomputeWaitTimes,
  reorderQueue,
  type WalkInQueueEntry,
} from "../walk-in.js";
import { validateSeatReservation } from "../seats.js";
import {
  computeRoutingAnalytics,
  evaluateRoutingRules,
  validateRoutingResponses,
  type RoutingCondition,
  type RoutingFormDefinition,
  type RoutingResponses,
} from "../routing-forms.js";
import {
  validateEventType,
  validateQuestionResponses,
  type BookingQuestion,
} from "../event-types.js";
import {
  buildEmbedUrl,
  generateEmbedSnippet,
  validateEmbedConfig,
  type EmbedConfig,
} from "../embed.js";
import {
  getAutoRejectDeadline,
  isPendingBookingOverdue,
} from "../confirmation-mode.js";
import { getAvailableSlots } from "../slot-engine.js";
import type { AvailabilityRuleInput, BookingInput } from "../types.js";

const d = (iso: string) => new Date(iso);

function booking(
  start: string,
  end: string,
  extra: Partial<BookingInput> = {},
): BookingInput {
  return { startsAt: d(start), endsAt: d(end), status: "confirmed", ...extra };
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

describe("payments", () => {
  const payment = (o: Partial<PaymentRecord>): PaymentRecord => ({
    id: "p",
    bookingId: "b",
    stripePaymentIntentId: "pi_1",
    amountCents: 5000,
    currency: "USD",
    status: "succeeded",
    paymentType: "prepayment",
    refundAmountCents: 0,
    createdAt: d("2026-03-01T00:00:00Z"),
    ...o,
  });

  it("formats zero-decimal currencies without dividing by 100", () => {
    expect(formatPaymentAmount(500, "JPY")).toBe("¥500");
    expect(formatPaymentAmount(15000, "krw")).toBe("₩15,000");
  });

  it("formats three-decimal currencies by dividing by 1000", () => {
    expect(formatPaymentAmount(5250, "KWD")).toContain("5.250");
    expect(formatPaymentAmount(5250, "BHD")).not.toContain("52.5");
  });

  it("keeps ISK and UGX on Stripe's two-decimal representation", () => {
    expect(formatPaymentAmount(500000, "ISK")).toContain("5,000");
    expect(formatPaymentAmount(500000, "UGX")).toContain("5,000");
  });

  it("nets a fully refunded payment to zero, not to a loss", () => {
    const summary = computePaymentSummary([
      payment({ status: "refunded", amountCents: 8000, refundAmountCents: 8000 }),
    ]);
    expect(summary.netRevenueCents).toBe(0);
  });

  it("does not count a fee retained from a deposit as new money", () => {
    const summary = computePaymentSummary([
      payment({ paymentType: "deposit", status: "partially_refunded", refundAmountCents: 2500 }),
      payment({ paymentType: "cancellation_fee", amountCents: 2500 }),
    ]);
    expect(summary.totalRevenueCents).toBe(5000);
    expect(summary.netRevenueCents).toBe(2500);
  });

  it("still counts a cancellation fee charged on its own PaymentIntent", () => {
    const summary = computePaymentSummary([
      payment({ paymentType: "deposit" }),
      payment({ paymentType: "cancellation_fee", amountCents: 2500, stripePaymentIntentId: "pi_2" }),
      payment({ paymentType: "cancellation_fee", amountCents: 100, stripePaymentIntentId: null }),
    ]);
    expect(summary.netRevenueCents).toBe(7600);
  });

  it("does not count an uncaptured or released hold as revenue", () => {
    const summary = computePaymentSummary([
      payment({ paymentType: "no_show_hold", status: "authorized" }),
      payment({ paymentType: "no_show_hold", status: "released" }),
    ]);
    expect(summary.netRevenueCents).toBe(0);
    expect(summary.countByStatus).toEqual({ authorized: 1, released: 1 });
  });

  it("picks the right tier from an unsorted policy without mutating it", () => {
    const policy = [
      { hoursBefore: 0, feePercentage: 100 },
      { hoursBefore: 24, feePercentage: 0 },
    ];
    const snapshot = structuredClone(policy);
    const result = evaluateCancellationFee(
      policy, d("2026-03-15T14:00:00Z"), d("2026-03-08T14:00:00Z"), 5000,
    );
    expect(result.feeCents).toBe(0);
    expect(policy).toEqual(snapshot);
  });

  it("rejects invalid dates and amounts instead of charging a fee", () => {
    const policy = [
      { hoursBefore: 24, feePercentage: 0 },
      { hoursBefore: 0, feePercentage: 100 },
    ];
    const start = d("2026-03-15T14:00:00Z");
    expect(() => evaluateCancellationFee(policy, start, new Date(NaN), 5000)).toThrow();
    expect(() => evaluateCancellationFee(policy, start, d("2026-03-01T00:00:00Z"), NaN)).toThrow();
    expect(() => validateCancellationPolicy([{ hoursBefore: NaN, feePercentage: 0 }])).toThrow();
    expect(() => validateCancellationPolicy([{ hoursBefore: 0, feePercentage: NaN }])).toThrow();
  });

  it("rejects NaN deposits instead of silently skipping them", () => {
    expect(() => computeDepositAmount({ depositPercentage: NaN }, 10000)).toThrow();
    expect(() => requiresDeposit({ depositCents: NaN }, 10000)).toThrow();
  });

  it("fee and refund always sum to the original amount", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000_000 }),
        fc.double({ min: 0, max: 100, noNaN: true }),
        (amount, feePercentage) => {
          const r = evaluateCancellationFee(
            [{ hoursBefore: 0, feePercentage }],
            d("2026-03-15T14:00:00Z"), d("2026-03-15T13:00:00Z"), amount,
          );
          expect(Number.isInteger(r.feeCents)).toBe(true);
          expect(r.feeCents + r.refundCents).toBe(amount);
          expect(r.refundCents).toBeGreaterThanOrEqual(0);
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// Kiosk
// ---------------------------------------------------------------------------

describe("kiosk", () => {
  const RULES: AvailabilityRuleInput[] = [
    {
      rrule: "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
      startTime: "09:00",
      endTime: "17:00",
      timezone: "UTC",
    },
  ];
  const breakBlock = (start: string, end: string) => ({
    title: "Break",
    startTime: d(start),
    endTime: d(end),
    blockType: "break" as const,
    recurring: false,
  });

  it("stores a break on the provider's local date, not the UTC date", () => {
    // 20:00-20:30 on Mar 9 in New York is already Mar 10 in UTC.
    const evening = breakBlockToOverride(
      breakBlock("2026-03-10T00:00:00Z", "2026-03-10T00:30:00Z"), "America/New_York",
    );
    expect(evening).toEqual({
      date: d("2026-03-09T00:00:00Z"), isUnavailable: true, startTime: "20:00", endTime: "20:30",
    });
    // 08:00 on Mar 10 in Tokyo is still Mar 9 in UTC.
    const morning = breakBlockToOverride(
      breakBlock("2026-03-09T23:00:00Z", "2026-03-10T00:00:00Z"), "Asia/Tokyo",
    );
    expect(morning.date).toEqual(d("2026-03-10T00:00:00Z"));
    expect(morning.startTime).toBe("08:00");
  });

  it("reads the provider's clock on a server that is changing its own", () => {
    // 02:30 and 03:00 on Mar 8 in Tokyo. On a New York server 02:30 does not
    // exist that day, and used to come back as 03:30.
    const serverTz = process.env.TZ;
    try {
      for (const tz of ["UTC", "America/New_York", "Asia/Tokyo"]) {
        process.env.TZ = tz;
        expect(
          breakBlockToOverride(breakBlock("2026-03-07T17:30:00Z", "2026-03-07T18:00:00Z"), "Asia/Tokyo"),
        ).toMatchObject({ date: d("2026-03-08T00:00:00Z"), startTime: "02:30", endTime: "03:00" });
      }
    } finally {
      if (serverTz === undefined) delete process.env.TZ;
      else process.env.TZ = serverTz;
    }
  });

  it("refuses a block that one override cannot hold", () => {
    const convert = (start: string, end: string) => breakBlockToOverride(breakBlock(start, end), "UTC");
    expect(() => convert("2026-03-09T09:00:00Z", "2026-03-11T17:00:00Z")).toThrow(RangeError);
    expect(() => convert("2026-03-09T09:00:00Z", "2026-03-10T09:30:00Z")).toThrow(RangeError);
    // Same start and end would be read as a full 24 hours
    expect(() => convert("2026-03-09T09:00:00Z", "2026-03-09T09:00:00Z")).toThrow(RangeError);
    expect(convert("2026-03-09T00:00:00Z", "2026-03-10T00:00:00Z")).toMatchObject({ startTime: "00:00", endTime: "00:00" });
    expect(convert("2026-03-09T22:00:00Z", "2026-03-10T02:00:00Z")).toMatchObject({ startTime: "22:00", endTime: "02:00" });
  });

  it("warns that a recurring block only covers its first day", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const block = breakBlock("2026-03-09T12:00:00Z", "2026-03-09T13:00:00Z");
      breakBlockToOverride(block, "UTC");
      expect(warn).not.toHaveBeenCalled();
      breakBlockToOverride({ ...block, recurring: true }, "UTC");
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });

  it("blocks only the break itself when the override reaches the slot engine", () => {
    // 19:00-20:00 in New York, i.e. 23:00Z-00:00Z
    const override = breakBlockToOverride(
      breakBlock("2026-03-10T23:00:00Z", "2026-03-11T00:00:00Z"), "America/New_York",
    );
    const slots = getAvailableSlots(
      [{ rrule: "FREQ=DAILY", startTime: "17:00", endTime: "22:00", timezone: "America/New_York" }],
      [override], [],
      { start: d("2026-03-10T00:00:00Z"), end: d("2026-03-10T23:59:59Z") },
      "America/New_York",
      { duration: 60, now: d("2026-03-01T00:00:00Z") },
    ).map((s) => s.localStart);
    expect(slots).not.toContain("2026-03-10T19:00:00");
    expect(slots).toContain("2026-03-10T18:00:00");
    expect(slots).toContain("2026-03-10T20:00:00");
  });

  it("rejects a resize to a zero, negative or invalid length", () => {
    const at = (end: Date) =>
      validateReschedule("confirmed", RULES, [], [], d("2026-03-10T10:00:00Z"), end);
    expect(at(d("2026-03-10T10:00:00Z"))).toEqual({ valid: false, reason: "invalid_range" });
    expect(at(d("2026-03-10T09:30:00Z")).valid).toBe(false);
    expect(at(new Date(NaN)).valid).toBe(false);
  });

  it("reports a direct overlap even when a buffer-only conflict is listed first", () => {
    const result = validateReschedule(
      "confirmed", RULES, [],
      [
        booking("2026-03-10T11:05:00Z", "2026-03-10T12:00:00Z", { id: "near" }),
        booking("2026-03-10T10:30:00Z", "2026-03-10T10:45:00Z", { id: "direct" }),
      ],
      d("2026-03-10T10:00:00Z"), d("2026-03-10T11:00:00Z"), 15, 0,
    );
    expect(result.reason).toBe("conflict");
    expect(result.conflictDetails?.bookingId).toBe("direct");
  });

  it("reports unbuffered times for a conflicting booking that has no id", () => {
    const result = validateReschedule(
      "confirmed", RULES, [],
      [booking("2026-03-10T10:30:00Z", "2026-03-10T10:45:00Z")],
      d("2026-03-10T10:00:00Z"), d("2026-03-10T11:00:00Z"), 15, 15,
    );
    expect(result.conflictDetails?.startsAt).toEqual(d("2026-03-10T10:30:00Z"));
    expect(result.conflictDetails?.endsAt).toEqual(d("2026-03-10T10:45:00Z"));
  });

  it("treats rescheduled as terminal", () => {
    expect(canReschedule("rescheduled")).toBe(false);
  });

  it("returns only active conflicts from validateBreakBlock", () => {
    const active = booking("2026-03-10T12:00:00Z", "2026-03-10T12:30:00Z");
    const cancelled = { ...active, status: "cancelled" as const };
    const result = validateBreakBlock(
      breakBlock("2026-03-10T12:00:00Z", "2026-03-10T13:00:00Z"), [cancelled, active],
    );
    expect(result.conflictingBookings).toEqual([active]);
  });

  it("rejects a break with an invalid date", () => {
    const block = { ...breakBlock("2026-03-10T12:00:00Z", "2026-03-10T13:00:00Z"), endTime: new Date(NaN) };
    expect(validateBreakBlock(block, []).valid).toBe(false);
  });

  it("shows every provider for an empty visibleIds list, as documented", () => {
    const result = resolveKioskProviders(
      [{ id: "p1", displayName: "A", acceptingWalkIns: true, queueCount: 0 }], [],
    );
    expect(result[0].visible).toBe(true);
  });

  it("does not let undefined settings erase org or built-in defaults", () => {
    const result = resolveKioskSettings(
      { slotHeightPx: undefined, defaultView: undefined, compactFields: { price: undefined } },
      { defaultView: "week" },
    );
    expect(result.slotHeightPx).toBe(DEFAULT_KIOSK_SETTINGS.slotHeightPx);
    expect(result.defaultView).toBe("week");
    expect(result.compactFields.price).toBe(false);
  });

  it("rejects NaN numeric settings", () => {
    for (const key of ["autoLockMinutes", "slotHeightPx", "dayStartHour", "dayEndHour"] as const) {
      expect(validateKioskSettings({ [key]: NaN }).valid).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Walk-in
// ---------------------------------------------------------------------------

describe("walk-in", () => {
  const now = d("2026-03-09T10:00:00Z");
  const entry = (id: string, o: Partial<WalkInQueueEntry> = {}): WalkInQueueEntry => ({
    id,
    bookingId: `bk-${id}`,
    providerId: "p",
    queuePosition: 1,
    estimatedWaitMinutes: 0,
    checkedInAt: now,
    serviceStartedAt: null,
    completedAt: null,
    status: "queued",
    customerName: "C",
    eventTypeId: "e",
    durationMinutes: 30,
    createdAt: now,
    updatedAt: now,
    ...o,
  });

  it("counts the booking in progress when people are already queued", () => {
    const bookings = [booking("2026-03-09T09:45:00Z", "2026-03-09T10:45:00Z")];
    expect(estimateWaitTime([entry("1")], bookings, 30, now).estimatedMinutes).toBe(75);
    expect(recomputeWaitTimes([entry("1")], bookings, now)[0].estimatedWaitMinutes).toBe(45);
  });

  it("does not promise a start that runs into the next booking", () => {
    const bookings = [booking("2026-03-09T10:10:00Z", "2026-03-09T11:10:00Z")];
    expect(estimateWaitTime([], bookings, 30, now).estimatedMinutes).toBe(70);
    expect(estimateWaitTime([], bookings, 10, now).estimatedMinutes).toBe(0);
  });

  it("waits until a booking ends, including the idle gap before it", () => {
    const bookings = [booking("2026-03-09T10:50:00Z", "2026-03-09T11:50:00Z")];
    expect(estimateWaitTime([entry("1")], bookings, 30, now).estimatedMinutes).toBe(110);
    const waits = recomputeWaitTimes(
      [entry("1", { queuePosition: 1 }), entry("2", { queuePosition: 2 })], bookings, now,
    ).map((e) => e.estimatedWaitMinutes);
    expect(waits).toEqual([0, 110]);
  });

  it("accounts for queued customers who are themselves pushed past a booking", () => {
    // q1 (30 min) cannot fit before 10:10, so it runs 11:10-11:40.
    const bookings = [booking("2026-03-09T10:10:00Z", "2026-03-09T11:10:00Z")];
    expect(findNextAvailableGap([entry("1")], bookings, 30, 0, 0, now)).toEqual(
      d("2026-03-09T11:40:00Z"),
    );
  });

  it("leaves the after-buffer free between a walk-in and the next booking", () => {
    const bookings = [booking("2026-03-09T10:30:00Z", "2026-03-09T11:00:00Z")];
    expect(findNextAvailableGap([], bookings, 30, 0, 15, now)).toEqual(d("2026-03-09T11:15:00Z"));
    expect(findNextAvailableGap([], bookings, 15, 0, 15, now)).toEqual(now);
  });

  it("does not count a walk-in's own booking row on top of its queue entry", () => {
    const queue = [
      entry("1", { status: "in_service", serviceStartedAt: d("2026-03-09T09:50:00Z") }),
      entry("2", { queuePosition: 2 }),
    ];
    const bookings = [
      booking("2026-03-09T09:50:00Z", "2026-03-09T10:20:00Z", { id: "bk-1" }),
      booking("2026-03-09T10:20:00Z", "2026-03-09T10:50:00Z", { id: "bk-2" }),
    ];
    expect(estimateWaitTime(queue, bookings, 30, now).estimatedMinutes).toBe(50);
    expect(recomputeWaitTimes(queue, bookings, now)[1].estimatedWaitMinutes).toBe(20);
  });

  it("keeps an in-service entry that has no serviceStartedAt", () => {
    const result = recomputeWaitTimes(
      [entry("1", { status: "in_service" }), entry("2", { queuePosition: 2 })], [], now,
    );
    expect(result.map((e) => [e.id, e.estimatedWaitMinutes])).toEqual([["1", 0], ["2", 30]]);
  });

  it("does not duplicate an entry whose id is sent twice", () => {
    const result = reorderQueue([entry("a"), entry("b", { queuePosition: 2 })], ["b", "b", "a"]);
    expect(result.map((e) => [e.id, e.queuePosition])).toEqual([["b", 1], ["a", 2]]);
  });

  it("matches a brute-force schedule and leaves its inputs alone", () => {
    const at = (min: number) => new Date(now.getTime() + min * 60000);
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 40 }), { maxLength: 5 }),
        fc.array(fc.tuple(fc.integer({ min: -60, max: 240 }), fc.integer({ min: 1, max: 90 })), { maxLength: 6 }),
        fc.integer({ min: 1, max: 60 }),
        (durations, raw, service) => {
          const queue = durations.map((durationMinutes, i) =>
            entry(String(i), { durationMinutes, queuePosition: i + 1 }));
          const bookings: BookingInput[] = raw.map(([s, len]) => ({
            startsAt: at(s), endsAt: at(s + len), status: "confirmed",
          }));
          const before = structuredClone({ queue, bookings });

          let cursor = 0;
          const expected = [...durations, service].map((len) => {
            while (raw.some(([s, l]) => cursor < s + l && cursor + len > s)) cursor++;
            const start = cursor;
            cursor += len;
            return start;
          });

          expect(recomputeWaitTimes(queue, bookings, now).map((e) => e.estimatedWaitMinutes))
            .toEqual(expected.slice(0, -1));
          expect(estimateWaitTime(queue, bookings, service, now).estimatedMinutes)
            .toBe(expected.at(-1));
          expect(findNextAvailableGap(queue, bookings, service, 0, 0, now))
            .toEqual(at(expected.at(-1)!));
          expect({ queue, bookings }).toEqual(before);
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// Seats
// ---------------------------------------------------------------------------

describe("seats", () => {
  it("spots a duplicate attendee regardless of email case or whitespace", () => {
    const attendees = [
      { id: "1", bookingId: "b", attendeeEmail: "Ana@Example.com", attendeeName: "Ana", status: "confirmed" as const },
    ];
    expect(() => validateSeatReservation(5, attendees, " ana@example.com")).toThrow("already has");
  });
});

// ---------------------------------------------------------------------------
// Routing forms
// ---------------------------------------------------------------------------

describe("routing forms", () => {
  const form = (condition: RoutingCondition): RoutingFormDefinition => ({
    id: "f",
    title: "T",
    fields: [{ key: "s", label: "S", type: "checkbox", options: ["a", "b", "c"], required: true }],
    rules: [{ id: "r", conditions: [condition], logic: "AND", eventTypeId: "e1", priority: 1 }],
    fallback: { eventTypeId: "e2" },
  });
  const matches = (
    operator: RoutingCondition["operator"],
    value: string | string[],
    response: string | string[],
  ) => evaluateRoutingRules(form({ fieldKey: "s", operator, value }), { s: response }).matched;

  it("handles a list of condition values for every operator", () => {
    expect(matches("not_equals", ["a", "b"], "a")).toBe(false);
    expect(matches("not_equals", ["a", "b"], "c")).toBe(true);
    expect(matches("equals", ["a", "b"], ["b", "a"])).toBe(true);
    expect(matches("equals", ["a", "b"], ["a"])).toBe(false);
    expect(matches("contains", ["a", "b"], "xbx")).toBe(true);
  });

  it("rejects an unticked required checkbox group", () => {
    const f = form({ fieldKey: "s", operator: "equals", value: "a" });
    expect(() => validateRoutingResponses(f, { s: [] })).toThrow("is required");
    expect(() => validateRoutingResponses(f, { s: false } as unknown as RoutingResponses)).toThrow("is required");
    expect(() => validateRoutingResponses(f, { s: "  " })).toThrow("is required");
    expect(() => validateRoutingResponses(f, { s: ["a"] })).not.toThrow();
  });

  it("reports destinations for ids without evt_/prv_/tm_ prefixes", () => {
    const uuid = "6f1c1f0e-9e0b-4f39-9b1a-0d7f8a3c2b11";
    const submission = (id: string, destination: object) => ({
      id, formId: "f", responses: {}, createdAt: d("2026-03-01T00:00:00Z"),
      result: { matched: true, matchedRule: null, ...destination },
    });
    const { routeDistribution } = computeRoutingAnalytics([
      submission("1", { eventTypeId: uuid }),
      submission("2", { eventTypeId: uuid }),
      submission("3", { providerId: "marcus" }),
      submission("4", { teamId: "team" }),
    ]);
    expect(routeDistribution).toEqual([
      { eventTypeId: uuid, providerId: undefined, teamId: undefined, count: 2, percentage: 50 },
      { eventTypeId: undefined, providerId: "marcus", teamId: undefined, count: 1, percentage: 25 },
      { eventTypeId: undefined, providerId: undefined, teamId: "team", count: 1, percentage: 25 },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Event types
// ---------------------------------------------------------------------------

describe("event types", () => {
  it("rejects NaN, infinite and fractional numbers", () => {
    for (const field of [
      "durationMinutes", "bufferBefore", "bufferAfter",
      "minimumNoticeMinutes", "maxFutureDays", "maxSeats",
    ]) {
      for (const value of [NaN, Infinity, 30.5]) {
        expect(() => validateEventType({ [field]: value }), `${field}=${value}`).toThrow();
      }
    }
  });

  const q = (type: BookingQuestion["type"], isRequired = false): BookingQuestion => ({
    key: "k", label: "Q", type, isRequired, options: ["a", "b"],
  });
  const errors = (question: BookingQuestion, value: unknown) =>
    validateQuestionResponses([question], { k: value as string });

  it("does not let a wrongly typed answer skip validation", () => {
    expect(errors(q("single_select"), ["evil"])).toHaveLength(1);
    expect(errors(q("multi_select"), "evil")).toHaveLength(1);
    expect(errors(q("email"), ["x"])).toHaveLength(1);
    expect(errors(q("phone"), true)).toHaveLength(1);
    expect(errors(q("number"), ["x"])).toHaveLength(1);
    expect(errors(q("short_text"), { $ne: 1 })).toHaveLength(1);
    expect(errors(q("checkbox"), ["x"])).toHaveLength(1);
    // An object like this throws when interpolated into the error message
    expect(errors(q("multi_select"), [{ toString: 1 }])).toHaveLength(1);
  });

  it("accepts the shapes real forms send", () => {
    expect(errors(q("multi_select"), "a")).toEqual([]);
    expect(errors(q("multi_select"), ["a", "b"])).toEqual([]);
    expect(errors(q("number"), "12.5")).toEqual([]);
    expect(errors(q("number"), 12)).toEqual([]);
    expect(errors(q("checkbox"), false)).toEqual([]);
    expect(errors(q("checkbox", true), true)).toEqual([]);
    expect(errors(q("checkbox", true), "on")).toEqual([]);
  });

  it("rejects an oversized email without running the pattern on it", () => {
    const started = performance.now();
    expect(errors(q("email"), `a@${".".repeat(100_000)}@`)).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("treats blank text and an unticked box as unanswered when required", () => {
    expect(errors(q("short_text", true), "   ")).toEqual(['"Q" is required.']);
    expect(errors(q("checkbox", true), false)).toEqual(['"Q" is required.']);
    expect(errors(q("number", true), " ")).toEqual(['"Q" is required.']);
  });
});

// ---------------------------------------------------------------------------
// Embed
// ---------------------------------------------------------------------------

describe("embed", () => {
  const config = (o: Partial<EmbedConfig> = {}): EmbedConfig => ({
    providerId: "ana", eventTypeSlug: "cut", mode: "popup", baseUrl: "https://b.example.com", ...o,
  });

  it("closes the script tag so the rest of the host page still renders", () => {
    expect(generateEmbedSnippet(config())).toMatch(/\n><\/script>$/);
  });

  it("escapes baseUrl and borderRadius like every other attribute", () => {
    const snippet = generateEmbedSnippet(config({
      baseUrl: 'https://b.example.com/"><img src=x onerror=alert(1)>',
      branding: { borderRadius: '"><img src=y>' as unknown as number },
    }));
    expect(snippet).not.toContain("<img");
  });

  it("does not double the slash when baseUrl ends with one", () => {
    expect(generateEmbedSnippet(config({ baseUrl: "https://b.example.com/" })))
      .toContain('src="https://b.example.com/embed/');
  });

  it("only accepts http(s) base URLs", () => {
    expect(() => validateEmbedConfig(config({ baseUrl: "data:text/javascript,alert(1)//" }))).toThrow();
    expect(() => validateEmbedConfig(config({ baseUrl: "javascript:alert(1)//" }))).toThrow();
    expect(() => validateEmbedConfig(config({ baseUrl: "http://localhost:3000" }))).not.toThrow();
  });

  it("rejects redirect paths that browsers resolve to another host", () => {
    for (const redirectUrl of ["//evil.com", "/\\evil.com", "/\t/evil.com"]) {
      expect(() => validateEmbedConfig(config({ redirectUrl })), redirectUrl).toThrow();
    }
  });

  it("rejects a NaN border radius", () => {
    expect(() => validateEmbedConfig(config({ branding: { borderRadius: NaN } }))).toThrow();
  });

  it("encodes path segments and keeps the baseUrl path", () => {
    expect(buildEmbedUrl(config({ providerId: "a/b?x=1#y", baseUrl: "https://b.example.com/app/" })))
      .toBe("https://b.example.com/app/embed/a%2Fb%3Fx%3D1%23y/cut");
    expect(() => buildEmbedUrl(config({ providerId: ".." }))).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Confirmation mode
// ---------------------------------------------------------------------------

describe("confirmation mode", () => {
  it("falls back to the default timeout for NaN so bookings still expire", () => {
    const created = d("2026-03-08T10:00:00Z");
    expect(getAutoRejectDeadline(created, NaN)).toEqual(d("2026-03-09T10:00:00Z"));
    expect(isPendingBookingOverdue(created, d("2026-04-08T10:00:00Z"), NaN)).toBe(true);
  });
});
