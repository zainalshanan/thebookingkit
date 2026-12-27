/**
 * Regression tests for the slot, resource, team, limit and recurrence engines:
 * DST, date boundaries, overrides, buffers, and agreement between listing slots
 * and checking a single one.
 */
import { afterEach, describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  applySlotRelease,
  assignHost,
  assignResource,
  cancelFutureOccurrences,
  computeBookingLimits,
  computeWindowFillRates,
  filterSlotsByLimits,
  generateOccurrences,
  getAvailableSlots,
  getResourceAvailableSlots,
  getResourcePoolSummary,
  getTeamSlots,
  getTimezoneOffset,
  InvalidRRuleError,
  isResourceSlotAvailable,
  isSlotAvailable,
  normalizeToUTC,
  parseRecurrence,
  utcToLocal,
  type AvailabilityOverrideInput,
  type AvailabilityRuleInput,
  type BookingInput,
  type ResourceInput,
  type TeamMemberInput,
} from "../index.js";

const NOW = new Date("2020-01-01T00:00:00Z");
const d = (iso: string) => new Date(iso);
const day = (date: string, until = date) => ({
  start: d(`${date}T00:00:00.000Z`),
  end: d(`${until}T23:59:59.999Z`),
});
const rule = (
  timezone: string,
  startTime = "09:00",
  endTime = "17:00",
  extra: Partial<AvailabilityRuleInput> = {},
): AvailabilityRuleInput => ({ rrule: "FREQ=DAILY", startTime, endTime, timezone, ...extra });
const booking = (
  startsAt: string,
  endsAt: string,
  status: BookingInput["status"] = "confirmed",
  guestCount?: number,
): BookingInput => ({ startsAt: d(startsAt), endsAt: d(endsAt), status, guestCount });
const resource = (id: string, extra: Partial<ResourceInput> = {}): ResourceInput => ({
  id,
  name: id,
  type: "table",
  capacity: 4,
  isActive: true,
  rules: [rule("UTC")],
  overrides: [],
  bookings: [],
  ...extra,
});
/** Local HH:mm starts of every slot */
const starts = (slots: Array<{ localStart: string }>) =>
  slots.map((s) => s.localStart.slice(11, 16));

const originalTz = process.env.TZ;
afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

describe("DST conversions", () => {
  it.each([
    // Skipped local times resolve to the first instant after the gap
    ["America/New_York", "2026-03-08T02:30:00", "2026-03-08T07:00:00.000Z"],
    ["Europe/London", "2026-03-29T01:30:00", "2026-03-29T01:00:00.000Z"],
    ["Australia/Lord_Howe", "2026-10-04T02:15:00", "2026-10-03T15:30:00.000Z"],
    ["America/Santiago", "2026-09-06T00:00:00", "2026-09-06T04:00:00.000Z"],
    ["Africa/Cairo", "2026-04-24T00:30:00", "2026-04-23T22:00:00.000Z"],
    // Repeated local times resolve to the first occurrence
    ["America/New_York", "2026-11-01T01:30:00", "2026-11-01T05:30:00.000Z"],
    ["Europe/London", "2026-10-25T01:30:00", "2026-10-25T00:30:00.000Z"],
    ["Australia/Lord_Howe", "2026-04-05T01:45:00", "2026-04-04T14:45:00.000Z"],
    // Ordinary times at the far ends of the date line
    ["Pacific/Kiritimati", "2026-03-09T09:00:00", "2026-03-08T19:00:00.000Z"],
    ["Pacific/Pago_Pago", "2026-03-09T09:00:00", "2026-03-09T20:00:00.000Z"],
  ])("%s %s", (timezone, local, utc) => {
    expect(normalizeToUTC(local, timezone)).toBe(utc);
  });

  it("does not depend on the server's timezone", () => {
    for (const tz of ["UTC", "America/New_York", "Australia/Lord_Howe", "Pacific/Kiritimati"]) {
      process.env.TZ = tz;
      // 02:30 on March 8 does not exist in New York, but does in Tokyo
      expect(utcToLocal("2026-03-07T17:30:00Z", "Asia/Tokyo")).toBe("2026-03-08T02:30:00");
      expect(normalizeToUTC("2026-03-08T02:30:00", "Asia/Tokyo")).toBe("2026-03-07T17:30:00.000Z");
    }
  });

  it("reports the offset in force at the given instant", () => {
    expect(getTimezoneOffset("America/New_York", d("2026-03-08T06:59:00Z"))).toBe("-05:00");
    expect(getTimezoneOffset("America/New_York", d("2026-03-08T07:00:00Z"))).toBe("-04:00");
    expect(getTimezoneOffset("America/New_York", d("2026-11-01T06:30:00Z"))).toBe("-05:00");
    expect(getTimezoneOffset("Asia/Kolkata", d("2026-03-08T07:00:00Z"))).toBe("+05:30");
  });

  it("rejects dates that do not exist", () => {
    expect(() => normalizeToUTC("2026-02-30T10:00:00", "UTC")).toThrow();
    expect(() => normalizeToUTC("not a date", "UTC")).toThrow();
  });
});

describe("availability windows across DST", () => {
  it("does not open for 24 hours when DST skips the whole window", () => {
    for (const [timezone, start, end, date] of [
      ["America/New_York", "02:00", "03:00", "2026-03-08"],
      ["America/Santiago", "00:00", "01:00", "2026-09-06"],
      ["Africa/Cairo", "00:00", "01:00", "2026-04-24"],
    ]) {
      const slots = getAvailableSlots([rule(timezone, start, end)], [], [], day(date), timezone, {
        now: NOW,
      });
      expect(slots).toEqual([]);
    }
  });

  it("keeps the closing time of an overnight window on the clock", () => {
    // 22:00 to 06:00 is 7 hours in spring and 9 in autumn
    for (const [date, count] of [
      ["2026-03-07", 7],
      ["2026-10-31", 9],
    ] as const) {
      const slots = getAvailableSlots(
        [rule("America/New_York", "22:00", "06:00")],
        [],
        [],
        day(date),
        "America/New_York",
        { duration: 60, now: NOW },
      );
      expect(slots).toHaveLength(count);
      expect(slots.at(-1)!.localEnd.slice(11, 16)).toBe("06:00");
    }
  });

  it("keeps a midnight opening on its own date in zones that change at midnight", () => {
    const tz = "America/Santiago";
    const slots = getAvailableSlots([rule(tz, "00:00", "03:00")], [], [], day("2026-09-06"), tz, {
      duration: 60,
      now: NOW,
    });
    expect(slots.map((s) => s.localStart)).toEqual(["2026-09-06T01:00:00", "2026-09-06T02:00:00"]);
    expect(
      getAvailableSlots(
        [rule(tz, "00:00", "03:00")],
        [{ date: d("2026-09-06T00:00:00Z"), isUnavailable: true }],
        [],
        day("2026-09-06"),
        tz,
        { duration: 60, now: NOW },
      ),
    ).toEqual([]);
  });
});

describe("date ranges and date boundaries", () => {
  it("reads UTC-midnight bounds as the provider's calendar dates", () => {
    for (const tz of ["Pacific/Kiritimati", "Pacific/Auckland", "Pacific/Pago_Pago"]) {
      const slots = getAvailableSlots([rule(tz)], [], [], day("2026-03-09"), tz, {
        duration: 60,
        now: NOW,
      });
      expect(slots).toHaveLength(8);
      expect(new Set(slots.map((s) => s.localStart.slice(0, 10)))).toEqual(new Set(["2026-03-09"]));
    }
  });

  it("reads a range whose bounds are the same instant as that whole day", () => {
    const starts = (iso: string) =>
      getAvailableSlots([rule("America/New_York")], [], [], { start: d(iso), end: d(iso) }, "America/New_York", {
        duration: 60,
        now: d("2026-03-01T00:00:00Z"),
      }).map((s) => s.localStart);
    const whole = starts("2026-03-10T00:00:00Z");
    expect(whole).toHaveLength(8);
    expect(starts("2026-03-10T04:00:00Z")).toEqual(whole); // midnight in New York
    expect(starts("2026-03-10T12:00:00Z")).toEqual(whole);
  });

  it("covers a customer's local day for a provider on another date", () => {
    // March 9 in Auckland, for an Auckland provider
    const range = { start: d("2026-03-08T11:00:00Z"), end: d("2026-03-09T10:59:59.999Z") };
    for (const rrule of ["FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU"]) {
      const slots = getAvailableSlots(
        [rule("Pacific/Auckland", "09:00", "17:00", { rrule })],
        [],
        [],
        range,
        "Pacific/Auckland",
        { duration: 60, now: NOW },
      );
      expect(slots[0].localStart).toBe("2026-03-09T09:00:00");
      expect(slots).toHaveLength(8);
    }
  });

  it("keeps the rest of today when the range starts now", () => {
    // Monday 11:00 in New York, and Monday 18:00 in Los Angeles (already Tuesday in UTC)
    for (const [tz, now, end, first] of [
      ["America/New_York", "2026-03-09T15:00:00Z", "17:00", "2026-03-09T11:00:00"],
      ["America/Los_Angeles", "2026-03-10T01:00:00Z", "21:00", "2026-03-09T18:00:00"],
    ]) {
      const slots = getAvailableSlots(
        [rule(tz, "09:00", end)],
        [],
        [],
        { start: d(now), end: new Date(d(now).getTime() + 7 * 86_400_000) },
        tz,
        { duration: 60, now: d(now) },
      );
      expect(slots.map((s) => s.localStart)).toContain(first);
    }
  });

  it("applies validFrom and validUntil to each day, inclusively", () => {
    for (const tz of ["Pacific/Auckland", "America/Los_Angeles", "UTC"]) {
      const rules = [
        rule(tz, "09:00", "10:00", {
          validFrom: d("2026-03-10T00:00:00Z"),
          validUntil: d("2026-03-12T00:00:00Z"),
        }),
      ];
      const slots = getAvailableSlots(rules, [], [], day("2026-03-01", "2026-03-31"), tz, {
        duration: 60,
        now: NOW,
      });
      expect(slots.map((s) => s.localStart.slice(0, 10))).toEqual([
        "2026-03-10",
        "2026-03-11",
        "2026-03-12",
      ]);
      for (const slot of slots) {
        expect(isSlotAvailable(rules, [], [], d(slot.startTime), d(slot.endTime)).available).toBe(true);
      }
    }
  });
});

describe("overrides", () => {
  const block = (startTime?: string, endTime?: string): AvailabilityOverrideInput => ({
    date: d("2026-03-09T00:00:00Z"),
    startTime,
    endTime,
    isUnavailable: true,
  });
  const open = (startTime: string, endTime: string, date = "2026-03-09") => ({
    date: d(`${date}T00:00:00Z`),
    startTime,
    endTime,
    isUnavailable: false,
  });
  const list = (rules: AvailabilityRuleInput[], overrides: AvailabilityOverrideInput[], range = day("2026-03-09")) =>
    getAvailableSlots(rules, overrides, [], range, "UTC", { duration: 60, now: NOW });

  it("blocks only the given hours of a partial-day block", () => {
    const rules = [rule("UTC", "09:00", "15:00")];
    expect(starts(list(rules, [block("12:00", "13:00")]))).toEqual(["09:00", "10:00", "11:00", "13:00", "14:00"]);
    expect(
      isSlotAvailable(rules, [block("12:00", "13:00")], [], d("2026-03-09T12:30:00Z"), d("2026-03-09T13:30:00Z")),
    ).toEqual({ available: false, reason: "blocked_date" });
    expect(
      isSlotAvailable(rules, [block("12:00", "13:00")], [], d("2026-03-09T09:00:00Z"), d("2026-03-09T10:00:00Z")),
    ).toEqual({ available: true });
  });

  it("combines several replacement windows on one date", () => {
    const slots = list([rule("UTC")], [open("09:00", "10:00"), open("14:00", "15:00")]);
    expect(starts(slots)).toEqual(["09:00", "14:00"]);
  });

  it("replaces the regular hours in isSlotAvailable too", () => {
    expect(
      isSlotAvailable([rule("UTC")], [open("12:00", "14:00")], [], d("2026-03-09T09:00:00Z"), d("2026-03-09T10:00:00Z")),
    ).toEqual({ available: false, reason: "outside_availability" });
  });

  it("lets a full-day block win over replacement hours in either order", () => {
    expect(list([rule("UTC")], [open("10:00", "14:00"), block()])).toEqual([]);
    expect(list([rule("UTC")], [block(), open("10:00", "14:00")])).toEqual([]);
  });

  it("supports replacement hours that run past midnight", () => {
    expect(starts(list([rule("UTC")], [open("22:00", "01:00")]))).toEqual(["22:00", "23:00", "00:00"]);
  });

  it("ignores replacement hours for dates outside the range", () => {
    expect(starts(list([rule("UTC", "09:00", "10:00")], [open("09:00", "17:00", "2026-03-20")]))).toEqual(["09:00"]);
  });

  it("treats both sides of midnight alike around a blocked date", () => {
    const rules = [rule("UTC", "22:00", "02:00")];
    // The 9th is blocked: its own shift is gone, and the 8th's ends at midnight
    const slots = list(rules, [block()], day("2026-03-08", "2026-03-10"));
    expect(slots.map((s) => s.localStart.slice(5, 16))).toEqual([
      "03-08T22:00",
      "03-08T23:00",
      "03-10T22:00",
      "03-10T23:00",
      "03-11T00:00",
      "03-11T01:00",
    ]);
    expect(isSlotAvailable(rules, [block()], [], d("2026-03-10T01:00:00Z"), d("2026-03-10T02:00:00Z")).available).toBe(false);
  });

  it("uses the override's timezone when there are no rules", () => {
    const overrides = [{ ...open("09:00", "10:00"), timezone: "America/New_York" }];
    expect(list([], overrides)[0].startTime).toBe("2026-03-09T13:00:00.000Z");
    expect(isSlotAvailable([], overrides, [], d("2026-03-09T13:00:00Z"), d("2026-03-09T14:00:00Z")).available).toBe(true);
  });
});

describe("slot generation", () => {
  it("offers a time once when rules overlap", () => {
    const rules = [rule("UTC", "09:00", "12:00"), rule("UTC", "10:00", "13:00")];
    const slots = getAvailableSlots(rules, [], [], day("2026-03-09"), "UTC", { duration: 60, now: NOW });
    expect(starts(slots)).toEqual(["09:00", "10:00", "11:00", "12:00"]);
  });

  it("throws on unusable input instead of looping forever", () => {
    const list = (r: AvailabilityRuleInput, options = {}, range = day("2026-03-09")) =>
      getAvailableSlots([r], [], [], range, "UTC", { now: NOW, ...options });
    expect(() => list(rule("UTC"), { duration: NaN })).toThrow("duration must be positive");
    expect(() => list(rule("UTC"), { slotInterval: NaN })).toThrow("slotInterval must be positive");
    expect(() => list(rule("UTC"), { slotInterval: 1e-9 })).toThrow("slotInterval must be positive");
    expect(() => list(rule("UTC", "9am", "17:00"))).toThrow("Invalid time of day");
    expect(() => list(rule("UTC", "09:00", "25:00"))).toThrow("Invalid time of day");
    expect(() => list(rule("UTC"), {}, { start: d("nope"), end: d("2026-03-09") })).toThrow("valid dates");
  });

  it("accepts times with seconds and a 24:00 closing time", () => {
    const list = (r: AvailabilityRuleInput) =>
      starts(getAvailableSlots([r], [], [], day("2026-03-09"), "UTC", { duration: 60, now: NOW }));
    expect(list(rule("UTC", "09:00:00", "11:00:00"))).toEqual(["09:00", "10:00"]);
    expect(list(rule("UTC", "22:00", "24:00"))).toEqual(["22:00", "23:00"]);
    expect(list(rule("UTC", "22:00", "00:00"))).toEqual(["22:00", "23:00"]);
  });

  it("rejects a slot that does not end after it starts", () => {
    for (const end of ["2026-03-09T10:00:00Z", "2026-03-09T09:00:00Z"]) {
      expect(isSlotAvailable([rule("UTC")], [], [], d("2026-03-09T10:00:00Z"), d(end)).available).toBe(false);
    }
  });

  it("handles a year of slots against thousands of bookings quickly", () => {
    const bookings = Array.from({ length: 5000 }, (_, i) => {
      const start = Date.UTC(2027, 0, 1) + i * 100 * 60_000;
      return { startsAt: new Date(start), endsAt: new Date(start + 30 * 60_000), status: "confirmed" as const };
    });
    const began = performance.now();
    const slots = getAvailableSlots([rule("America/New_York")], [], bookings, day("2027-01-01", "2027-12-31"), "UTC", {
      duration: 15,
      now: NOW,
    });
    expect(slots.length).toBeGreaterThan(5000);
    expect(performance.now() - began).toBeLessThan(2000);
  });
});

describe("bookings from untyped callers", () => {
  it("accepts ISO strings when listing, as when checking", () => {
    const booking = {
      startsAt: "2026-03-09T10:00:00Z",
      endsAt: "2026-03-09T11:00:00Z",
      status: "confirmed",
    } as unknown as BookingInput;
    const slots = getAvailableSlots([rule("UTC")], [], [booking], day("2026-03-09", "2026-03-09"), "UTC", {
      duration: 60,
      now: d("2026-03-01T00:00:00Z"),
    }).map((s) => s.startTime);
    expect(slots).toContain("2026-03-09T09:00:00.000Z");
    expect(slots).not.toContain("2026-03-09T10:00:00.000Z");
  });
});

describe("buffers", () => {
  const ten = d("2026-03-09T10:00:00Z");
  const eleven = d("2026-03-09T11:00:00Z");
  const twelve = d("2026-03-09T12:00:00Z");

  it.each([
    [15, 0],
    [0, 15],
  ])("are the same whichever appointment is booked first (before %i, after %i)", (before, after) => {
    const conflict = { available: false, reason: "buffer_conflict" };
    const early: BookingInput = { startsAt: ten, endsAt: eleven, status: "confirmed" };
    const late: BookingInput = { startsAt: eleven, endsAt: twelve, status: "confirmed" };
    expect(isSlotAvailable([rule("UTC")], [], [early], eleven, twelve, before, after)).toEqual(conflict);
    expect(isSlotAvailable([rule("UTC")], [], [late], ten, eleven, before, after)).toEqual(conflict);
    for (const b of [early, late]) {
      const pool = [resource("r", { bookings: [b] })];
      const [start, end] = b === early ? [eleven, twelve] : [ten, eleven];
      expect(isResourceSlotAvailable(pool, "r", start, end, before, after)).toEqual(conflict);
      expect(() => assignResource(pool, start, end, { bufferBefore: before, bufferAfter: after })).toThrow();
    }
  });

  it("may overlap, so the larger one decides", () => {
    const existing: BookingInput = { startsAt: ten, endsAt: eleven, status: "confirmed" };
    const at = (iso: string) =>
      isSlotAvailable([rule("UTC")], [], [existing], d(iso), new Date(d(iso).getTime() + 1_800_000), 10, 15).available;
    expect(at("2026-03-09T11:10:00Z")).toBe(false);
    expect(at("2026-03-09T11:15:00Z")).toBe(true);
    expect(at("2026-03-09T09:15:00Z")).toBe(true);
  });
});

describe("parseRecurrence", () => {
  const dates = (rrule: string, start: string, end: string) =>
    parseRecurrence(rrule, day(start, end), "09:00", "10:00").map((o) => o.date);

  it("keeps the phase of INTERVAL whatever range is queried", () => {
    const rrule = "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO";
    const all = dates(rrule, "2026-03-01", "2026-04-30");
    expect(dates(rrule, "2026-03-01", "2026-03-15").concat(dates(rrule, "2026-03-16", "2026-04-30"))).toEqual(all);
    expect(dates(rrule, "2026-03-09", "2026-03-15").concat(dates(rrule, "2026-03-02", "2026-03-08"))).toHaveLength(1);
    // Before the default anchor as well
    expect(dates("FREQ=DAILY", "2019-03-01", "2019-03-03")).toHaveLength(3);
  });

  it("agrees with isSlotAvailable about biweekly rules", () => {
    const rules = [rule("UTC", "09:00", "10:00", { rrule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO" })];
    const offered = getAvailableSlots(rules, [], [], day("2026-03-02", "2026-03-29"), "UTC", { duration: 60, now: NOW });
    expect(offered).toHaveLength(2);
    const accepted = ["02", "09", "16", "23"].filter(
      (n) => isSlotAvailable(rules, [], [], d(`2026-03-${n}T09:00:00Z`), d(`2026-03-${n}T10:00:00Z`)).available,
    );
    expect(accepted).toEqual(offered.map((s) => s.startTime.slice(8, 10)));
  });

  it("honours DTSTART, inline or on its own line", () => {
    expect(dates("DTSTART:20260302T090000Z\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", "2026-03-09", "2026-03-31")).toEqual([
      "2026-03-16",
      "2026-03-30",
    ]);
    expect(dates("DTSTART;TZID=America/New_York:20260304T090000\nRRULE:FREQ=WEEKLY", "2026-03-01", "2026-03-19")).toEqual([
      "2026-03-04",
      "2026-03-11",
      "2026-03-18",
    ]);
    // COUNT counts from DTSTART, not from the start of the query
    expect(dates("DTSTART:20260302T000000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3", "2026-03-09", "2026-04-30")).toEqual([
      "2026-03-09",
      "2026-03-16",
    ]);
  });

  it("anchors INTERVAL and COUNT on validFrom when there is no DTSTART", () => {
    const at = (rrule: string) =>
      getAvailableSlots(
        [rule("UTC", "09:00", "10:00", { rrule, validFrom: d("2026-03-09T00:00:00Z") })],
        [],
        [],
        day("2026-03-16", "2026-04-30"),
        "UTC",
        { duration: 60, now: NOW },
      ).map((s) => s.startTime.slice(5, 10));
    expect(at("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO").slice(0, 2)).toEqual(["03-23", "04-06"]);
    expect(at("FREQ=WEEKLY;BYDAY=MO;COUNT=3")).toEqual(["03-16", "03-23"]);
    expect(at("FREQ=DAILY;COUNT=9")).toEqual(["03-16", "03-17"]);
  });

  it("applies BYSETPOS to whole periods", () => {
    // First of Monday/Wednesday, queried from a Wednesday
    expect(dates("FREQ=WEEKLY;BYDAY=MO,WE;BYSETPOS=1", "2026-03-04", "2026-03-17")).toEqual(["2026-03-09", "2026-03-16"]);
    expect(dates("FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", "2026-03-15", "2026-05-31")).toEqual([
      "2026-03-31",
      "2026-04-30",
      "2026-05-29",
    ]);
  });

  it("returns each date once and takes no time from the rule", () => {
    expect(dates("FREQ=DAILY;BYHOUR=9,10;BYMINUTE=0,30", "2026-03-01", "2026-03-02")).toEqual(["2026-03-01", "2026-03-02"]);
  });

  it("accepts date-only EXDATE values", () => {
    expect(dates("FREQ=DAILY\nEXDATE;VALUE=DATE:20260302", "2026-03-01", "2026-03-03")).toEqual(["2026-03-01", "2026-03-03"]);
  });

  it.each(["", "FREQ=SECONDLY", "FREQ=HOURLY", "FREQ=DAILY;INTERVAL=0", "FREQ=DAILY;INTERVAL=-1"])(
    "rejects %j",
    (rrule) => {
      expect(() => dates(rrule, "2026-03-01", "2026-03-31")).toThrow(InvalidRRuleError);
    },
  );

  it("does not hang on a rule that never matches", () => {
    const began = performance.now();
    expect(dates("FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30", "2026-03-01", "2026-03-31")).toEqual([]);
    // Without the guard this takes minutes. Generous, because CI runners are slow.
    expect(performance.now() - began).toBeLessThan(10_000);
  });

  it("matches a plain calendar for monthly and yearly rules", () => {
    expect(dates("FREQ=MONTHLY;BYMONTHDAY=31", "2026-01-01", "2026-06-30")).toEqual(["2026-01-31", "2026-03-31", "2026-05-31"]);
    expect(dates("FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29", "2026-01-01", "2032-12-31")).toEqual(["2028-02-29", "2032-02-29"]);
    expect(dates("FREQ=WEEKLY;BYDAY=MO;UNTIL=20260309", "2026-03-01", "2026-03-31")).toEqual(["2026-03-02", "2026-03-09"]);
  });
});

describe("resources", () => {
  const at = (iso: string) => d(`2026-03-09T${iso}:00Z`);
  const options = { duration: 60, now: NOW };

  it("frees the slot a rescheduled booking left", () => {
    const pool = [resource("r", { capacity: 1, bookings: [booking("2026-03-09T09:00:00Z", "2026-03-09T10:00:00Z", "rescheduled")] })];
    expect(starts(getResourceAvailableSlots(pool, day("2026-03-09"), "UTC", options))).toContain("09:00");
    expect(getResourcePoolSummary(pool, day("2026-03-09"), "UTC", options)[0].availableResources).toBe(1);
  });

  it("does not assign a resource that is closed", () => {
    const blocked = resource("blocked", { overrides: [{ date: d("2026-03-09T00:00:00Z"), isUnavailable: true }] });
    const evening = resource("evening", { rules: [rule("UTC", "18:00", "22:00")] });
    const free = resource("free", { capacity: 8 });
    expect(assignResource([blocked, evening, free], at("10:00"), at("11:00")).resourceId).toBe("free");
    expect(() => assignResource([blocked, evening], at("10:00"), at("11:00"))).toThrow("all_booked");
    // No schedule at all: nothing to check against
    expect(assignResource([resource("bare", { rules: [] })], at("10:00"), at("11:00")).resourceId).toBe("bare");
  });

  it("does not offer a party more seats than are left", () => {
    const pool = [resource("r", { bookings: [booking("2026-03-09T09:00:00Z", "2026-03-09T10:00:00Z", "confirmed", 3)] })];
    const list = (minCapacity: number) =>
      starts(getResourceAvailableSlots(pool, day("2026-03-09"), "UTC", { ...options, minCapacity }));
    expect(list(1)).toContain("09:00");
    expect(list(2)).not.toContain("09:00");
  });

  it("applies the type and size filters, now, and a useful reason to pool checks", () => {
    const pool = [resource("t", { capacity: 2 }), resource("room", { type: "room", capacity: 8, bookings: [booking("2026-03-09T09:00:00Z", "2026-03-09T10:00:00Z")] })];
    const check = (opts: object) => isResourceSlotAvailable(pool, undefined, at("09:00"), at("10:00"), 0, 0, opts);
    expect(check({})).toEqual({ available: true, remainingCapacity: 2 });
    expect(check({ resourceType: "room" })).toEqual({ available: false, reason: "resource_booked" });
    expect(check({ minCapacity: 4 })).toEqual({ available: false, reason: "resource_booked" });
    expect(check({ now: at("10:00") }).available).toBe(false);
  });

  it("makes every function agree once sharedCapacity is set", () => {
    const partly = [resource("r", { bookings: [booking("2026-03-09T09:00:00Z", "2026-03-09T10:00:00Z", "confirmed", 2)] })];
    for (const sharedCapacity of [true, false]) {
      const offered = getResourceAvailableSlots(partly, day("2026-03-09"), "UTC", { ...options, sharedCapacity });
      expect(starts(offered).includes("09:00")).toBe(sharedCapacity);
      const check = isResourceSlotAvailable(partly, "r", at("09:00"), at("10:00"), 0, 0, { sharedCapacity });
      expect(check).toEqual(
        sharedCapacity ? { available: true, remainingCapacity: 2 } : { available: false, reason: "resource_booked" },
      );
      const assign = (requestedCapacity: number) =>
        assignResource(partly, at("09:00"), at("10:00"), { sharedCapacity, requestedCapacity });
      if (sharedCapacity) expect(assign(2).resourceId).toBe("r");
      else expect(() => assign(2)).toThrow("all_booked");
      expect(() => assign(3)).toThrow("all_booked");
      const summary = getResourcePoolSummary(partly, day("2026-03-09"), "UTC", { ...options, sharedCapacity });
      expect(summary[0].availableResources).toBe(sharedCapacity ? 1 : 0);
    }
  });
});

describe("slot release", () => {
  const config = { strategy: "fill_earlier_first" as const, threshold: 50, windowBoundaries: ["12:00"] };
  const morning = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      booking(`2026-03-09T${String(8 + i).padStart(2, "0")}:00:00Z`, `2026-03-09T${String(9 + i).padStart(2, "0")}:00:00Z`),
    );
  const options = { duration: 60, now: NOW, slotRelease: config };
  const rules = [rule("UTC", "08:00", "16:00")];

  it("releases the afternoon once the morning reaches the threshold", () => {
    const list = (n: number) => starts(getAvailableSlots(rules, [], morning(n), day("2026-03-09"), "UTC", options));
    expect(list(1)).toEqual(["09:00", "10:00", "11:00"]);
    expect(list(2)).toEqual(["10:00", "11:00", "12:00", "13:00", "14:00", "15:00"]);
  });

  it("measures the fill rate of a pool over all of its resources", () => {
    // Every morning hour has a booking, but on only one table out of four
    const pool = ["a", "b", "c", "d"].map((id) => resource(id, { rules, bookings: id === "a" ? morning(4) : [] }));
    const slots = getResourceAvailableSlots(pool, day("2026-03-09"), "UTC", options);
    expect(starts(slots)).toEqual(["08:00", "09:00", "10:00", "11:00"]);
  });

  it("never reports a window as more than full", () => {
    const slot = { start: d("2026-03-09T09:00:00Z"), end: d("2026-03-09T10:00:00Z") };
    const halves = [booking("2026-03-09T09:00:00Z", "2026-03-09T09:30:00Z"), booking("2026-03-09T09:30:00Z", "2026-03-09T10:00:00Z")];
    expect(computeWindowFillRates([slot], halves, [], "UTC").get("2026-03-09-window-0")).toBe(1);
  });

  it("uses 24-hour days for the rolling window on any server", () => {
    const now = d("2026-03-07T12:00:00Z");
    const slots = [{ start: d("2026-03-09T12:00:00Z"), end: d("2026-03-09T13:00:00Z") }];
    for (const tz of ["UTC", "America/New_York"]) {
      process.env.TZ = tz;
      const window = { strategy: "rolling_window" as const, windowSize: 2, unit: "days" as const };
      expect(applySlotRelease(slots, window, [], "UTC", now).slots).toHaveLength(1);
      expect(filterSlotsByLimits(slots, [], { maxFutureDays: 2 }, now)).toHaveLength(1);
    }
  });
});

describe("booking limits in the provider's timezone", () => {
  // 20:00 on Sunday March 8 in New York, which is Monday March 9 in UTC
  const sundayEvening = [booking("2026-03-09T00:00:00Z", "2026-03-09T01:00:00Z")];
  const timezone = "America/New_York";

  it("counts a booking on its local day and week", () => {
    const status = (date: string) =>
      computeBookingLimits(sundayEvening, { maxBookingsPerDay: 1, maxBookingsPerWeek: 1 }, d(date), timezone);
    expect(status("2026-03-08T00:00:00Z")).toMatchObject({ dailyCount: 1, weeklyCount: 1, canBook: false });
    expect(status("2026-03-09T00:00:00Z")).toMatchObject({ dailyCount: 0, weeklyCount: 0, canBook: true });
    // An instant within the local day works too
    expect(status("2026-03-09T01:30:00Z").dailyCount).toBe(1);
  });

  it("filters by local day, and can offer every slot of a day that has room", () => {
    const hours = [13, 14, 15].map((h) => ({ start: d(`2026-03-09T${h}:00:00Z`), end: d(`2026-03-09T${h + 1}:00:00Z`) }));
    const limits = { maxBookingsPerDay: 1 };
    expect(filterSlotsByLimits(hours, sundayEvening, limits, NOW, { timezone })).toHaveLength(1);
    expect(filterSlotsByLimits(hours, sundayEvening, limits, NOW, { timezone, mode: "choose_one" })).toHaveLength(3);
    expect(filterSlotsByLimits(hours, sundayEvening, limits, NOW, { mode: "choose_one" })).toHaveLength(0);
  });
});

describe("recurring series", () => {
  it("keeps the wall-clock time across DST in the given timezone, on any server", () => {
    for (const tz of ["UTC", "America/New_York", "Asia/Tokyo"]) {
      process.env.TZ = tz;
      const series = generateOccurrences({
        startsAt: d("2026-03-02T14:00:00Z"), // 09:00 in New York
        durationMinutes: 60,
        frequency: "weekly",
        count: 3,
        timezone: "America/New_York",
      });
      expect(series.map((o) => o.startsAt.toISOString())).toEqual([
        "2026-03-02T14:00:00.000Z",
        "2026-03-09T13:00:00.000Z",
        "2026-03-16T13:00:00.000Z",
      ]);
    }
  });

  it("keeps the 31st, clamping short months, by the local date", () => {
    const series = generateOccurrences({
      startsAt: d("2026-02-01T01:00:00Z"), // January 31, 20:00 in New York
      durationMinutes: 60,
      frequency: "monthly",
      count: 5,
      timezone: "America/New_York",
    });
    expect(series.map((o) => utcToLocal(o.startsAt, "America/New_York").slice(5, 16))).toEqual([
      "01-31T20:00",
      "02-28T20:00",
      "03-31T20:00",
      "04-30T20:00",
      "05-31T20:00",
    ]);
  });

  it("rejects invalid input", () => {
    const input = { startsAt: NOW, durationMinutes: 60, frequency: "weekly" as const, count: 2 };
    for (const bad of [{ count: NaN }, { count: 1.5 }, { durationMinutes: NaN }, { startsAt: d("x") }, { frequency: "daily" as never }]) {
      expect(() => generateOccurrences({ ...input, ...bad })).toThrow(/Count|Duration|Start time|frequency/);
    }
  });

  it("does not cancel a booking that was already rescheduled", () => {
    const row = { index: 0, startsAt: d("2026-03-09T09:00:00Z"), endsAt: d("2026-03-09T10:00:00Z") };
    expect(
      cancelFutureOccurrences([{ ...row, id: "a", status: "rescheduled" }, { ...row, id: "b", status: "confirmed" }], NOW),
    ).toEqual({ cancelledIds: ["b"], skippedIds: ["a"] });
  });
});

describe("assignHost weights", () => {
  const member = (userId: string, weight: number): TeamMemberInput => ({
    userId, weight, role: "member", priority: 1, rules: [], overrides: [], bookings: [],
  });

  it("gives no share to weight 0, and splits evenly when everyone has weight 0", () => {
    expect(assignHost([member("a", 0), member("b", 1)], ["a", "b"], []).hostId).toBe("b");
    expect(assignHost([member("a", 0), member("b", 1)], ["a"], []).hostId).toBe("a");
    const zero = [member("a", 0), member("b", 0)];
    expect(assignHost(zero, ["a", "b"], [{ userId: "a", confirmedCount: 5 }]).hostId).toBe("b");
  });

  it("converges on the weights", () => {
    const members = [member("a", 1), member("b", 3)];
    const counts = { a: 0, b: 0 } as Record<string, number>;
    for (let i = 0; i < 400; i++) {
      counts[assignHost(members, ["a", "b"], Object.entries(counts).map(([userId, confirmedCount]) => ({ userId, confirmedCount }))).hostId]++;
    }
    expect(counts.a).toBeGreaterThanOrEqual(99);
    expect(counts.a).toBeLessThanOrEqual(101);
  });
});

// ---------------------------------------------------------------------------
// Listing slots and checking one slot must agree
// ---------------------------------------------------------------------------

describe("Property: a slot is accepted exactly when it is offered", () => {
  const QUARTER = 15 * 60_000;
  // Four days around a DST change in each zone, plus zones at both date-line ends
  const zones = fc.constantFrom(
    ["America/New_York", "2026-03-07"],
    ["America/New_York", "2026-10-31"],
    ["Australia/Lord_Howe", "2026-10-03"],
    ["Australia/Lord_Howe", "2026-04-04"],
    ["America/Santiago", "2026-09-05"],
    ["Africa/Cairo", "2026-04-23"],
    ["Pacific/Kiritimati", "2026-03-07"],
    ["Pacific/Pago_Pago", "2026-03-07"],
  );
  const time = fc.integer({ min: 0, max: 95 }).map(
    (q) => `${String(Math.floor(q / 4)).padStart(2, "0")}:${String((q % 4) * 15).padStart(2, "0")}`,
  );
  const scenario = zones.chain(([timezone, date]) => {
    const base = d(`${date}T00:00:00Z`).getTime();
    const offsetDay = fc.integer({ min: 0, max: 3 }).map((n) => new Date(base + n * 86_400_000));
    return fc.record({
      timezone: fc.constant(timezone),
      base: fc.constant(base),
      rules: fc.array(
        fc.record({
          rrule: fc.constantFrom("FREQ=DAILY", "FREQ=DAILY;INTERVAL=2", "FREQ=WEEKLY;BYDAY=SA,SU,MO", "FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO"),
          startTime: time,
          endTime: time,
          timezone: fc.constant(timezone),
          validFrom: fc.option(offsetDay),
          validUntil: fc.option(offsetDay),
        }),
        { maxLength: 3 },
      ),
      overrides: fc.array(
        fc.record({
          date: offsetDay,
          hours: fc.option(fc.tuple(time, time)),
          isUnavailable: fc.boolean(),
        }).map(({ date: overrideDate, hours, isUnavailable }) => ({
          date: overrideDate,
          startTime: hours?.[0] ?? null,
          endTime: hours?.[1] ?? null,
          isUnavailable,
          timezone,
        })),
        { maxLength: 3 },
      ),
      bookings: fc.array(
        fc.record({
          start: fc.integer({ min: 0, max: 5 * 96 }),
          length: fc.integer({ min: 1, max: 12 }),
          status: fc.constantFrom("confirmed", "pending", "cancelled", "rescheduled", "no_show", "completed"),
        }).map(({ start, length, status }): BookingInput => ({
          startsAt: new Date(base + start * QUARTER),
          endsAt: new Date(base + (start + length) * QUARTER),
          status: status as BookingInput["status"],
        })),
        { maxLength: 4 },
      ),
      duration: fc.constantFrom(15, 30, 45, 90),
      bufferBefore: fc.constantFrom(0, 15, 30),
      bufferAfter: fc.constantFrom(0, 15, 30),
    });
  });

  it("for a provider and for a resource", () => {
    let offeredTotal = 0;
    fc.assert(
      fc.property(scenario, (s) => {
        // An instant range, so that offers and checks cover the same times
        const range = { start: new Date(s.base + QUARTER / 3), end: new Date(s.base + 4 * 86_400_000 + QUARTER / 3) };
        const options = { duration: s.duration, slotInterval: 15, bufferBefore: s.bufferBefore, bufferAfter: s.bufferAfter, now: NOW };
        const pool = [resource("r", { rules: s.rules, overrides: s.overrides, bookings: s.bookings })];

        const offered = getAvailableSlots(s.rules, s.overrides, s.bookings, range, "UTC", options);
        const offeredStarts = offered.map((slot) => d(slot.startTime).getTime());
        const resourceStarts = getResourceAvailableSlots(pool, range, "UTC", { ...options, sharedCapacity: false }).map(
          (slot) => d(slot.startTime).getTime(),
        );

        const accepted: number[] = [];
        const resourceAccepted: number[] = [];
        for (let t = s.base - 96 * QUARTER; t <= range.end.getTime(); t += QUARTER) {
          const [start, end] = [new Date(t), new Date(t + s.duration * 60_000)];
          if (end <= range.start) continue;
          if (isSlotAvailable(s.rules, s.overrides, s.bookings, start, end, s.bufferBefore, s.bufferAfter).available) accepted.push(t);
          if (isResourceSlotAvailable(pool, "r", start, end, s.bufferBefore, s.bufferAfter).available) resourceAccepted.push(t);
        }

        expect(offeredStarts).toEqual(accepted);
        expect(resourceStarts).toEqual(accepted);
        expect(resourceAccepted).toEqual(accepted);
        offeredTotal += offered.length;
      }),
      { numRuns: 60 },
    );
    expect(offeredTotal).toBeGreaterThan(0);
  });

  it("for a collective team, which is free only when every member is", () => {
    fc.assert(
      fc.property(scenario, scenario, (a, b) => {
        const members: TeamMemberInput[] = [a, b].map((s, i) => ({
          userId: `u${i}`, role: "member", priority: 1, weight: 1,
          rules: s.rules, overrides: s.overrides, bookings: s.bookings,
        }));
        const range = { start: new Date(a.base), end: new Date(a.base + 3 * 86_400_000) };
        const options = { duration: 30, slotInterval: 15, now: NOW };
        const each = members.map(
          (m) => new Set(getAvailableSlots(m.rules, m.overrides, m.bookings, range, "UTC", options).map((s) => s.startTime)),
        );
        const collective = getTeamSlots(members, "collective", range, "UTC", options).map((s) => s.startTime);
        expect(collective).toEqual([...each[0]].filter((t) => each[1].has(t)));
        const union = getTeamSlots(members, "round_robin", range, "UTC", options).map((s) => s.startTime);
        expect(union).toEqual([...new Set([...each[0], ...each[1]])].sort());
      }),
      { numRuns: 40 },
    );
  });
});
