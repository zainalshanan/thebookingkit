import { test, expect } from "@playwright/test";
import { parseRecurrence } from "@thebookingkit/core";
import {
  buildDescription,
  buildRRule,
  DEFAULT_STATE,
  FREQUENCIES,
  getNextOccurrences,
  invalidExcludedDates,
  localToday,
  type GeneratorState,
} from "../../../docs/src/components/rrule-builder";

/**
 * The docs site has no test runner, so its RRULE generator is checked here:
 * whatever it previews must be what the slot engine makes of the rule it emits.
 */
const TODAY = "2026-12-27"; // a Sunday
/** Compare up to here, so both sides stop at the same date */
const HORIZON = "2037-01-01";

function engine(state: GeneratorState): string[] {
  const range = { start: new Date(`${TODAY}T00:00:00Z`), end: new Date(`${HORIZON}T00:00:00Z`) };
  return parseRecurrence(buildRRule(state, TODAY), range, "09:00", "17:00")
    .map((o) => o.date)
    .slice(0, 5);
}

test.describe("Docs RRULE generator", () => {
  test("previews the dates the engine produces", () => {
    // Every combination of the options, a few thousand rules
    for (const frequency of FREQUENCIES) {
      for (const interval of [1, 2, 3, 5]) {
        for (const days of [["MO"], ["WE", "MO"], ["SU"], ["FR", "SA", "TU"], []]) {
          if (frequency === "WEEKLY" && days.length === 0) continue; // the form warns instead
          for (const byMonthDay of ["", "1", "29", "31"]) {
            for (const end of [{}, { count: "3" }, { until: "2027-03-31" }, { count: "2", until: "2027-03-31" }]) {
              for (const startDate of ["", "2026-11-04", "2027-02-10"]) {
                const state = {
                  ...DEFAULT_STATE,
                  frequency,
                  interval,
                  days: days as GeneratorState["days"],
                  byMonthDay,
                  byMonth: byMonthDay === "29" ? "2" : "",
                  exdate: "20261228T000000Z,20270201",
                  startDate,
                  ...end,
                };
                const rule = buildRRule(state, TODAY);
                const preview = getNextOccurrences(state, TODAY).filter((d) => d <= HORIZON);
                expect(preview, rule).toEqual(engine(state));
              }
            }
          }
        }
      }
    }
  });

  test("emits exactly what was asked for", () => {
    const rule = (changes: Partial<GeneratorState>) => buildRRule({ ...DEFAULT_STATE, ...changes }, TODAY);
    expect(rule({})).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
    expect(rule({ until: "2027-01-08" })).toMatch(/UNTIL=20270108T000000Z$/);
    expect(rule({ until: "2027-01-08", count: "3" })).toBe(
      "DTSTART:20261227T000000Z\nFREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=3",
    );
    expect(rule({ frequency: "MONTHLY", days: ["WE", "MO"] })).toBe("FREQ=MONTHLY;BYDAY=1MO,1WE");
    expect(rule({ frequency: "YEARLY", byMonthDay: "15" })).toBe("FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=15");
  });

  test("describes the rule it emits", () => {
    const text = (changes: Partial<GeneratorState>) =>
      buildDescription({ ...DEFAULT_STATE, ...changes }, TODAY);
    expect(text({ frequency: "DAILY", interval: 2 })).toContain("Every 2 days");
    expect(text({ frequency: "MONTHLY", days: ["WE", "MO"] })).toContain("the first Monday and Wednesday");
    expect(text({ startTime: "" })).not.toContain("NaN");
  });

  test("uses the visitor's own date and flags dates the engine would reject", () => {
    expect(localToday(new Date(2026, 11, 27, 23, 30))).toBe("2026-12-27");
    expect(localToday(new Date(2026, 11, 27, 0, 30))).toBe("2026-12-27");
    expect(invalidExcludedDates({ ...DEFAULT_STATE, exdate: "2026-12-28, 20261229" })).toEqual(["2026-12-28"]);
  });
});
