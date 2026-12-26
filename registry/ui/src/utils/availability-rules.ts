/** A time range for a day of the week */
export interface TimeRange {
  startTime: string; // "HH:mm"
  endTime: string;   // "HH:mm"
}

/** Weekly availability schedule */
export type WeeklySchedule = Record<string, TimeRange[]>;

/** A recurring rule as stored in the `availability_rules` table */
export interface ScheduleRule extends TimeRange {
  /** Recurrence of the days the hours apply to, e.g. "FREQ=WEEKLY;BYDAY=MO,TU" */
  rrule: string;
}

/**
 * Convert a WeeklySchedule to RRULE strings for storage.
 *
 * Groups days with the same time ranges into single RRULE strings. Lives outside
 * the editor component so that server actions and route handlers can call it.
 *
 * @param schedule - The schedule from AvailabilityEditor
 * @param timezone - Provider's IANA timezone. When given, it is added to every
 *   rule, which makes them the rules `getAvailableSlots()` takes.
 */
export function scheduleToRRules(
  schedule: WeeklySchedule,
  timezone: string,
): Array<ScheduleRule & { timezone: string }>;
export function scheduleToRRules(schedule: WeeklySchedule): ScheduleRule[];
export function scheduleToRRules(
  schedule: WeeklySchedule,
  timezone?: string,
): Array<ScheduleRule & { timezone?: string }> {
  const dayMap: Record<string, string> = {
    monday: "MO",
    tuesday: "TU",
    wednesday: "WE",
    thursday: "TH",
    friday: "FR",
    saturday: "SA",
    sunday: "SU",
  };

  // Group days by their time ranges
  const groups = new Map<string, { days: string[]; startTime: string; endTime: string }>();

  for (const [dayKey, ranges] of Object.entries(schedule)) {
    const rruleDay = dayMap[dayKey];
    if (!rruleDay) continue;

    for (const range of ranges) {
      const key = `${range.startTime}-${range.endTime}`;
      const existing = groups.get(key);
      if (existing) {
        if (!existing.days.includes(rruleDay)) existing.days.push(rruleDay);
      } else {
        groups.set(key, {
          days: [rruleDay],
          startTime: range.startTime,
          endTime: range.endTime,
        });
      }
    }
  }

  return Array.from(groups.values()).map((group) => ({
    rrule: `FREQ=WEEKLY;BYDAY=${group.days.join(",")}`,
    startTime: group.startTime,
    endTime: group.endTime,
    ...(timezone ? { timezone } : {}),
  }));
}
