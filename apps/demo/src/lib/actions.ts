"use server";

import {
  getAvailableSlots,
  isSlotAvailable,
  generateAllSnippets,
  getTeamSlots,
  assignHost,
  computeBookingLimits,
  filterSlotsByLimits,
  getInitialBookingStatus,
  getAutoRejectDeadline,
  isPendingBookingOverdue,
  generateOccurrences,
  isValidFrequency,
  computeSeatAvailability,
  estimateWaitTime,
  evaluateRoutingRules,
  evaluateCancellationFee,
  resolveKioskSettings,
  isValidTimezone,
  validateQuestionResponses,
  CONFIRMATION_TIMEOUT_HOURS,
  BookingConflictError,
  ForbiddenError,
  ResourceUnavailableError,
  SerializationRetryExhaustedError,
  getResourceAvailableSlots,
  assignResource,
  getResourcePoolSummary,
  applySlotRelease,
  type DateRange,
  type Slot,
  type TeamSlot,
  type AvailabilityOverrideInput,
  type AssignmentStrategy,
  type TeamMemberInput,
  type MemberBookingCount,
  type BookingLimitsConfig,
  type LimitStatus,
  type RecurringSeriesInput,
  type WalkInQueueEntry,
  type RoutingFormDefinition,
  type RoutingResponses,
  type CancellationPolicy,
  type KioskSettings,
  type ResourceSlot,
  type ResourceAssignmentStrategy,
  type ResourcePoolSummary,
  type SlotReleaseConfig,
} from "@thebookingkit/core";
import {
  AVAILABILITY_RULES,
  getSeedBookings,
  toBookingInputs,
  type StoredBooking,
} from "./barber-data";
import {
  bookSlot,
  getAllBookings,
  getSchedule,
  updateBookingStatus,
  type Schedule,
} from "./data-access";
import { assertAdminAccess } from "./admin-access";
import {
  SERVICES,
  BARBER_SHOP,
  BOOKING_HORIZON_DAYS,
  BUFFER_MINUTES,
  FIELD_LIMITS,
  type Service,
} from "./constants";
import { getResourcePool, getResourceBookingCounts } from "./restaurant-data";
import { buildDayRange, isCalendarDate, nextDateOn, makeET, WEEKDAYS } from "./demo-utils";

// ---------------------------------------------------------------------------
// Input Validation Helpers
//
// Every exported function in this file is a public HTTP endpoint. TypeScript
// types are not checked at runtime, so arguments are treated as untrusted.
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+]?[\d\s()-]{7,20}$/;

/** Clamp untrusted numbers, so a request can't ask for a billion queue entries. */
function clampInt(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function safeTimezone(value: unknown): string {
  return typeof value === "string" && isValidTimezone(value) ? value : BARBER_SHOP.timezone;
}

/** Fall back to a sample day unless given a real date within about a year of today. */
function safeDate(value: unknown): string {
  if (isCalendarDate(value)) {
    const ahead = new Date(`${value}T00:00:00Z`).getTime() - Date.now();
    if (Math.abs(ahead) <= 400 * DAY_MS) return value;
  }
  return nextDateOn(WEEKDAYS);
}

function readText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Sample bookings in slot-engine form. The engine demos never include visitors' own bookings. */
function sampleBookings() {
  return toBookingInputs(getSeedBookings());
}

// ---------------------------------------------------------------------------
// Customer Actions
// ---------------------------------------------------------------------------

/** Why a slot can't be booked, worded for the customer */
class SlotUnavailableError extends Error {}

const UNAVAILABLE_REASONS: Record<string, string> = {
  outside_availability: "This time is outside business hours. Please choose another time.",
  already_booked: "This slot was just booked by someone else. Please choose another time.",
  buffer_conflict: "This slot is too close to another appointment. Please choose another time.",
  blocked_date: "This date is blocked. Please choose another date.",
};

/** The one definition of "bookable", shared by the slot list and the booking check. */
function computeBookableSlots(
  service: Service,
  schedule: Schedule,
  range: DateRange,
  timezone: string,
): Slot[] {
  const now = Date.now();
  const horizon = now + BOOKING_HORIZON_DAYS * DAY_MS;
  return getAvailableSlots(
    schedule.rules,
    schedule.overrides,
    schedule.bookings,
    range,
    timezone,
    {
      duration: service.duration,
      bufferBefore: BUFFER_MINUTES,
      bufferAfter: BUFFER_MINUTES,
    },
  ).filter((slot) => {
    const start = new Date(slot.startTime).getTime();
    return start > now && start <= horizon;
  });
}

/**
 * List the bookable slots on one calendar date, as the customer sees it.
 *
 * @param serviceSlug - Service to book
 * @param date - Calendar date (YYYY-MM-DD) in the customer's timezone
 * @param customerTimezone - Customer's IANA timezone
 */
export async function fetchSlots(
  serviceSlug: string,
  date: string,
  customerTimezone: string,
): Promise<Slot[]> {
  const service = SERVICES.find((s) => s.slug === serviceSlug);
  if (!service || !isCalendarDate(date)) return [];

  // A customer's day can straddle two of the shop's days (Tokyo's Wednesday is
  // New York's Tuesday evening plus Wednesday morning), so compute a day extra
  // on each side and keep what falls on the date they picked.
  const range = buildDayRange(date, 1);
  const slots = computeBookableSlots(
    service,
    await getSchedule(range),
    range,
    safeTimezone(customerTimezone),
  );
  return slots.filter((slot) => slot.localStart.startsWith(date));
}

/** What the customer chooses. Duration, end time and price are deliberately absent. */
export interface CreateBookingInput {
  serviceSlug: string;
  /** Start of the chosen slot (ISO 8601, UTC) */
  startTime: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  notes?: string;
  /** Answers to the service's custom questions, by question key */
  responses?: Record<string, string>;
}

export interface BookingResult {
  success: boolean;
  bookingId?: string;
  error?: string;
  /** True when the chosen time is the problem and the customer should pick another */
  slotTaken?: boolean;
}

/**
 * Book an appointment.
 *
 * The end time comes from the service, never from the client: trusting a
 * submitted end time lets anyone book one minute, or the whole day.
 *
 * @param input - The customer's choices
 */
export async function createBooking(input: CreateBookingInput): Promise<BookingResult> {
  const service = SERVICES.find((s) => s.slug === input?.serviceSlug);
  if (!service) return { success: false, error: "Service not found" };

  const startsAt = new Date(readText(input.startTime));
  if (Number.isNaN(startsAt.getTime())) return { success: false, error: "Invalid start time" };
  const endsAt = new Date(startsAt.getTime() + service.duration * MINUTE_MS);

  const customerName = readText(input.customerName);
  const customerEmail = readText(input.customerEmail);
  const customerPhone = readText(input.customerPhone);
  const notes = readText(input.notes);
  if (!customerName) return { success: false, error: "Name is required" };
  if (!EMAIL_RE.test(customerEmail)) return { success: false, error: "Valid email is required" };
  if (customerPhone && !PHONE_RE.test(customerPhone)) {
    return { success: false, error: "Invalid phone number" };
  }

  // Keep only answers to questions this service asks
  const questions = service.questions ?? [];
  const submitted: Record<string, unknown> = input.responses ?? {};
  const responses: Record<string, string> = {};
  for (const question of questions) {
    const answer = readText(submitted[question.key]);
    if (answer) responses[question.key] = answer;
  }
  const [questionError] = validateQuestionResponses(questions, responses);
  if (questionError) return { success: false, error: questionError };

  if (
    customerName.length > FIELD_LIMITS.name ||
    customerEmail.length > FIELD_LIMITS.email ||
    notes.length > FIELD_LIMITS.notes ||
    Object.values(responses).some((answer) => answer.length > FIELD_LIMITS.answer)
  ) {
    return { success: false, error: "One of the fields is too long" };
  }

  const range = {
    start: new Date(startsAt.getTime() - DAY_MS),
    end: new Date(endsAt.getTime() + DAY_MS),
  };

  const assertAvailable = (schedule: Schedule) => {
    const availability = isSlotAvailable(
      schedule.rules,
      schedule.overrides,
      schedule.bookings,
      startsAt,
      endsAt,
      BUFFER_MINUTES,
      BUFFER_MINUTES,
    );
    if (!availability.available) {
      throw new SlotUnavailableError(UNAVAILABLE_REASONS[availability.reason ?? ""]);
    }
    // isSlotAvailable() accepts any free time, including past ones and odd
    // starts like 9:07. Only accept a slot we would actually have offered.
    const offered = computeBookableSlots(service, schedule, range, BARBER_SHOP.timezone);
    if (!offered.some((slot) => slot.startTime === startsAt.toISOString())) {
      throw new SlotUnavailableError("This time can't be booked. Please choose one from the list.");
    }
  };

  try {
    const booking = await bookSlot(
      {
        service,
        startsAt,
        endsAt,
        status: getInitialBookingStatus(false),
        customerName,
        customerEmail,
        customerPhone: customerPhone || undefined,
        notes: notes || undefined,
        responses: Object.keys(responses).length > 0 ? responses : undefined,
      },
      range,
      assertAvailable,
    );
    return { success: true, bookingId: booking.id };
  } catch (error) {
    if (error instanceof SlotUnavailableError) {
      return { success: false, slotTaken: true, error: error.message };
    }
    if (error instanceof BookingConflictError) {
      return { success: false, slotTaken: true, error: UNAVAILABLE_REASONS.already_booked };
    }
    if (error instanceof SerializationRetryExhaustedError) {
      return { success: false, error: "We're very busy right now. Please try again." };
    }
    console.error("[demo] createBooking failed:", error);
    return { success: false, error: "Something went wrong on our side. Please try again." };
  }
}

// ---------------------------------------------------------------------------
// Admin Actions
// ---------------------------------------------------------------------------

export interface SerializedBooking {
  id: string;
  serviceTitle: string;
  serviceSlug: string;
  duration: number;
  startsAt: string;
  endsAt: string;
  status: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  notes?: string;
  responses?: Record<string, string>;
  createdAt: string;
}

function serializeBooking(b: StoredBooking): SerializedBooking {
  return {
    id: b.id,
    serviceTitle: b.service.title,
    serviceSlug: b.service.slug,
    duration: b.service.duration,
    startsAt: b.startsAt.toISOString(),
    endsAt: b.endsAt.toISOString(),
    status: b.status,
    customerName: b.customerName,
    customerEmail: b.customerEmail,
    customerPhone: b.customerPhone,
    notes: b.notes,
    responses: b.responses,
    createdAt: b.createdAt.toISOString(),
  };
}

/** Allowed admin status changes. `rescheduled` is missing because the demo has no reschedule flow. */
const STATUS_TRANSITIONS: Record<string, string[]> = {
  pending: ["confirmed", "rejected", "cancelled"],
  confirmed: ["completed", "cancelled", "no_show"],
};

export interface AdminBookingsResult {
  bookings: SerializedBooking[];
  error?: string;
}

/** List bookings for the admin view. */
export async function fetchBookings(): Promise<AdminBookingsResult> {
  try {
    assertAdminAccess();
  } catch (error) {
    if (error instanceof ForbiddenError) return { bookings: [], error: error.message };
    throw error;
  }
  return { bookings: (await getAllBookings()).map(serializeBooking) };
}

/**
 * Move a booking to a new status.
 *
 * @param id - Booking id
 * @param from - Status the admin was looking at
 * @param to - Status to change it to
 */
export async function changeBookingStatus(
  id: string,
  from: string,
  to: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    assertAdminAccess();
  } catch (error) {
    if (error instanceof ForbiddenError) return { success: false, error: error.message };
    throw error;
  }

  const allowed = Object.hasOwn(STATUS_TRANSITIONS, from) ? STATUS_TRANSITIONS[from] : [];
  if (!allowed.includes(to)) {
    return { success: false, error: `Cannot change a booking from "${from}" to "${to}"` };
  }
  if (typeof id !== "string" || !(await updateBookingStatus(id, from, to))) {
    return { success: false, error: "This booking has changed. The list has been refreshed." };
  }
  return { success: true };
}

// ---------------------------------------------------------------------------
// Feature Showcase Actions
// ---------------------------------------------------------------------------

export async function fetchSlotsComparison(
  dateISO: string,
  durations: number[],
  timezone: string,
): Promise<{ duration: number; slots: Slot[]; count: number }[]> {
  const { start: dayStart, end: dayEnd } = buildDayRange(safeDate(dateISO));

  const tz = safeTimezone(timezone);
  const requested = Array.isArray(durations) ? durations.slice(0, 6) : [];

  return requested.map((raw) => {
    const duration = clampInt(raw, 5, 480);
    const slots = getAvailableSlots(
      AVAILABILITY_RULES,
      [],
      sampleBookings(),
      { start: dayStart, end: dayEnd },
      tz,
      { duration, bufferBefore: 0, bufferAfter: 0 },
    );
    return { duration, slots, count: slots.length };
  });
}

export async function fetchBufferComparison(
  dateISO: string,
  timezone: string,
): Promise<{
  noBuffer: { slots: Slot[]; count: number };
  withBuffer: { slots: Slot[]; count: number };
}> {
  const { start: dayStart, end: dayEnd } = buildDayRange(safeDate(dateISO));
  const tz = safeTimezone(timezone);

  const noBuffer = getAvailableSlots(
    AVAILABILITY_RULES,
    [],
    sampleBookings(),
    { start: dayStart, end: dayEnd },
    tz,
    { duration: 30, bufferBefore: 0, bufferAfter: 0 },
  );

  const withBuffer = getAvailableSlots(
    AVAILABILITY_RULES,
    [],
    sampleBookings(),
    { start: dayStart, end: dayEnd },
    tz,
    { duration: 30, bufferBefore: 15, bufferAfter: 15 },
  );

  return {
    noBuffer: { slots: noBuffer, count: noBuffer.length },
    withBuffer: { slots: withBuffer, count: withBuffer.length },
  };
}

export async function fetchTimezoneComparison(
  dateISO: string,
  timezones: string[],
): Promise<{ timezone: string; slots: Slot[]; count: number }[]> {
  const { start: dayStart, end: dayEnd } = buildDayRange(safeDate(dateISO));

  const requested = Array.isArray(timezones) ? timezones.slice(0, 6) : [];

  return requested.map(safeTimezone).map((tz) => {
    const slots = getAvailableSlots(
      AVAILABILITY_RULES,
      [],
      [],
      { start: dayStart, end: dayEnd },
      tz,
      { duration: 30 },
    );
    return { timezone: tz, slots, count: slots.length };
  });
}

export async function fetchOverrideDemo(
  dateISO: string,
  timezone: string,
): Promise<{
  normal: { slots: Slot[]; count: number };
  blocked: { slots: Slot[]; count: number };
  custom: { slots: Slot[]; count: number };
}> {
  const { start: dayStart, end: dayEnd } = buildDayRange(safeDate(dateISO));

  const tz = safeTimezone(timezone);
  const opts = { duration: 30 as const };

  const normal = getAvailableSlots(
    AVAILABILITY_RULES, [], [], { start: dayStart, end: dayEnd }, tz, opts,
  );

  const blockedOverride: AvailabilityOverrideInput[] = [
    { date: dayStart, isUnavailable: true },
  ];
  const blocked = getAvailableSlots(
    AVAILABILITY_RULES, blockedOverride, [], { start: dayStart, end: dayEnd }, tz, opts,
  );

  const customOverride: AvailabilityOverrideInput[] = [
    { date: dayStart, startTime: "12:00", endTime: "15:00", isUnavailable: false },
  ];
  const custom = getAvailableSlots(
    AVAILABILITY_RULES, customOverride, [], { start: dayStart, end: dayEnd }, tz, opts,
  );

  return {
    normal: { slots: normal, count: normal.length },
    blocked: { slots: blocked, count: blocked.length },
    custom: { slots: custom, count: custom.length },
  };
}

export async function fetchEmbedSnippets(): Promise<
  { mode: string; description: string; html: string }[]
> {
  return generateAllSnippets({
    providerId: "fade-and-shave",
    eventTypeSlug: "haircut",
    baseUrl: "https://booking.fadeandshave.com",
    branding: { primaryColor: "#e94560" },
  });
}

// ---------------------------------------------------------------------------
// Booking Limits Action
// ---------------------------------------------------------------------------

export async function fetchBookingLimitsDemo(
  dateISO: string,
  maxPerDay: number,
  maxPerWeek: number,
  minNoticeMinutes: number,
): Promise<{
  status: LimitStatus;
  filteredCount: number;
  totalCount: number;
}> {
  const { start: dayStart, end: dayEnd } = buildDayRange(safeDate(dateISO));
  const tz = BARBER_SHOP.timezone;

  const limits: BookingLimitsConfig = {
    maxBookingsPerDay: clampInt(maxPerDay, 0, 100) || null,
    maxBookingsPerWeek: clampInt(maxPerWeek, 0, 500) || null,
    minNoticeMinutes: clampInt(minNoticeMinutes, 0, 10_080) || null,
  };

  const existingBookings = sampleBookings();
  const status = computeBookingLimits(existingBookings, limits, dayStart, tz);

  const allSlots = getAvailableSlots(
    AVAILABILITY_RULES,
    [],
    existingBookings,
    { start: dayStart, end: dayEnd },
    tz,
    { duration: 30 },
  );

  // filterSlotsByLimits expects { start: Date, end: Date }[] not Slot[]
  const slotRanges = allSlots.map((s) => ({ start: new Date(s.startTime), end: new Date(s.endTime) }));
  const filtered = filterSlotsByLimits(slotRanges, existingBookings, limits, new Date(), {
    timezone: tz,
    // A customer picks one slot, so a daily cap must not hide the rest of the day
    mode: "choose_one",
  });

  return {
    status,
    filteredCount: filtered.length,
    totalCount: allSlots.length,
  };
}

// ---------------------------------------------------------------------------
// Confirmation Mode Action
// ---------------------------------------------------------------------------

export async function fetchConfirmationModeDemo(requiresConfirmation: boolean): Promise<{
  initialStatus: string;
  deadline: string;
  isOverdue: boolean;
  timeoutHours: number;
}> {
  const now = new Date();
  const initialStatus = getInitialBookingStatus(requiresConfirmation === true);
  const deadline = getAutoRejectDeadline(now);
  const isOverdue = isPendingBookingOverdue(now);

  return {
    initialStatus,
    deadline: deadline.toISOString(),
    isOverdue,
    timeoutHours: CONFIRMATION_TIMEOUT_HOURS,
  };
}

// ---------------------------------------------------------------------------
// Team Scheduling Action
// ---------------------------------------------------------------------------

const TEAM_MEMBERS_DATA = [
  {
    userId: "marcus",
    name: "Marcus Johnson",
    role: "admin" as const,
    priority: 1,
    weight: 100,
    rules: [
      {
        rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
        startTime: "09:00",
        endTime: "18:00",
        timezone: "America/New_York",
      },
    ],
    confirmedCount: 12,
  },
  {
    userId: "darius",
    name: "Darius Wells",
    role: "member" as const,
    priority: 2,
    weight: 100,
    rules: [
      {
        rrule: "FREQ=WEEKLY;BYDAY=TU,WE,TH,FR,SA",
        startTime: "10:00",
        endTime: "19:00",
        timezone: "America/New_York",
      },
    ],
    confirmedCount: 8,
  },
  {
    userId: "elena",
    name: "Elena Cruz",
    role: "member" as const,
    priority: 3,
    weight: 80,
    rules: [
      {
        rrule: "FREQ=WEEKLY;BYDAY=MO,WE,FR,SA",
        startTime: "11:00",
        endTime: "17:00",
        timezone: "America/New_York",
      },
    ],
    confirmedCount: 5,
  },
];

export interface TeamDemoResult {
  strategy: AssignmentStrategy;
  slots: TeamSlot[];
  /** How many slots there are in total; `slots` holds only the first 20 */
  slotCount: number;
  /** Who assignHost() picked for the first slot. Null for collective, where everyone attends. */
  assignedHost: string | null;
  assignedReason: string | null;
  memberCounts: { userId: string; name: string; confirmedCount: number }[];
}

export async function fetchTeamSchedulingDemo(
  dateISO: string,
  requestedStrategy: AssignmentStrategy,
): Promise<TeamDemoResult> {
  const strategy: AssignmentStrategy =
    requestedStrategy === "collective" ? "collective" : "round_robin";
  const { start: dayStart, end: dayEnd } = buildDayRange(safeDate(dateISO));

  const members: TeamMemberInput[] = TEAM_MEMBERS_DATA.map((m) => ({
    userId: m.userId,
    role: m.role,
    priority: m.priority,
    weight: m.weight,
    rules: m.rules,
    overrides: [],
    bookings: [],
  }));

  const slots = getTeamSlots(
    members,
    strategy,
    { start: dayStart, end: dayEnd },
    "America/New_York",
    { duration: 30 },
  );

  const previewSlot = slots[0] ?? null;
  let assignedHost: string | null = null;
  let assignedReason: string | null = null;

  if (previewSlot && strategy === "round_robin") {
    const bookingCounts: MemberBookingCount[] = TEAM_MEMBERS_DATA.map((m) => ({
      userId: m.userId,
      confirmedCount: m.confirmedCount,
    }));
    const result = assignHost(members, previewSlot.availableMembers, bookingCounts);
    assignedHost = result.hostId;
    assignedReason = result.reason;
  }

  return {
    strategy,
    slots: slots.slice(0, 20),
    slotCount: slots.length,
    assignedHost,
    assignedReason,
    memberCounts: TEAM_MEMBERS_DATA.map((m) => ({
      userId: m.userId,
      name: m.name,
      confirmedCount: m.confirmedCount,
    })),
  };
}

// ---------------------------------------------------------------------------
// Advanced Features Actions
// ---------------------------------------------------------------------------

export interface RecurringDemoResult {
  occurrences: { index: number; startsAt: string; endsAt: string }[];
  frequency: string;
  count: number;
}

export async function fetchRecurringDemo(
  requestedFrequency: "weekly" | "biweekly" | "monthly",
  requestedCount: number,
): Promise<RecurringDemoResult> {
  const frequency = isValidFrequency(requestedFrequency) ? requestedFrequency : "weekly";
  const count = clampInt(requestedCount, 1, 52);

  const input: RecurringSeriesInput = {
    // Next Monday at 10 AM shop time
    startsAt: makeET(nextDateOn([1]), 10, 0),
    durationMinutes: 30,
    frequency,
    count,
    // Keeps 10 AM at 10 AM when the clocks change partway through the series
    timezone: BARBER_SHOP.timezone,
  };

  const occurrences = generateOccurrences(input);

  return {
    occurrences: occurrences.map((o) => ({
      index: o.index,
      startsAt: o.startsAt.toISOString(),
      endsAt: o.endsAt.toISOString(),
    })),
    frequency,
    count,
  };
}

export interface SeatsDemoResult {
  maxSeats: number;
  bookedSeats: number;
  availableSeats: number;
  isFull: boolean;
}

export async function fetchSeatsDemo(
  requestedMax: number,
  requestedBooked: number,
): Promise<SeatsDemoResult> {
  const maxSeats = clampInt(requestedMax, 1, 100);
  const bookedSeats = clampInt(requestedBooked, 0, maxSeats);
  const attendees = Array.from({ length: bookedSeats }, (_, i) => ({
    id: `att-${i}`,
    bookingId: `bk-${i}`,
    attendeeEmail: `attendee${i}@example.com`,
    attendeeName: `Attendee ${i + 1}`,
    status: "confirmed" as const,
  }));
  const result = computeSeatAvailability(maxSeats, attendees);
  return result;
}

export interface WalkInDemoResult {
  estimatedWaitMinutes: number;
  queueLength: number;
  avgServiceMinutes: number;
}

export async function fetchWalkInDemo(
  requestedLength: number,
  requestedMinutes: number,
): Promise<WalkInDemoResult> {
  const queueLength = clampInt(requestedLength, 0, 50);
  const avgServiceMinutes = clampInt(requestedMinutes, 5, 240);
  const now = new Date();
  const queue: WalkInQueueEntry[] = Array.from({ length: queueLength }, (_, i) => ({
    id: `q-${i}`,
    bookingId: `bk-q-${i}`,
    providerId: "marcus",
    queuePosition: i + 1,
    estimatedWaitMinutes: i * avgServiceMinutes,
    checkedInAt: new Date(now.getTime() - i * avgServiceMinutes * 60000),
    serviceStartedAt: null,
    completedAt: null,
    status: "queued" as const,
    customerName: `Customer ${i + 1}`,
    eventTypeId: "haircut",
    durationMinutes: avgServiceMinutes,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));

  // estimateWaitTime(queue, existingBookings, serviceDuration)
  const estimate = estimateWaitTime(queue, [], avgServiceMinutes);

  return {
    estimatedWaitMinutes: estimate.estimatedMinutes,
    queueLength,
    avgServiceMinutes,
  };
}

export interface RoutingDemoResult {
  matched: boolean;
  destination: string | null;
  ruleLabel: string;
}

export async function fetchRoutingDemo(
  serviceType: string,
): Promise<RoutingDemoResult> {
  const form: RoutingFormDefinition = {
    id: "intake-form",
    title: "Service Intake",
    fields: [
      {
        key: "service_type",
        label: "What service do you need?",
        type: "dropdown",
        required: true,
        options: ["Haircut", "Beard Trim", "Deluxe Package"],
      },
    ],
    rules: [
      {
        id: "rule-deluxe",
        conditions: [
          { fieldKey: "service_type", operator: "equals", value: "Deluxe Package" },
        ],
        logic: "AND",
        eventTypeId: "deluxe-grooming",
        priority: 1,
      },
      {
        id: "rule-beard",
        conditions: [
          { fieldKey: "service_type", operator: "equals", value: "Beard Trim" },
        ],
        logic: "AND",
        eventTypeId: "beard-trim",
        priority: 2,
      },
    ],
    fallback: { eventTypeId: "haircut" },
  };

  const responses: RoutingResponses = { service_type: readText(serviceType) };
  const result = evaluateRoutingRules(form, responses);

  const destination = result.eventTypeId ?? result.providerId ?? result.teamId ?? null;

  return {
    matched: result.matched,
    destination,
    ruleLabel: result.matched
      ? `Routed to "${destination}"`
      : `Fallback: "${destination}"`,
  };
}

export interface CancellationDemoResult {
  feeAmount: number;
  feePercentage: number;
  formatted: string;
  tierId: string;
}

export async function fetchCancellationDemo(
  hoursBeforeBooking: number,
): Promise<CancellationDemoResult> {
  // CancellationPolicy = CancellationPolicyTier[] (array, sorted descending by hoursBefore)
  const policy: CancellationPolicy = [
    { hoursBefore: 24, feePercentage: 0 },
    { hoursBefore: 2, feePercentage: 50 },
    { hoursBefore: 0, feePercentage: 100 },
  ];

  // API: evaluateCancellationFee(policy, bookingStartsAt, cancelledAt, originalAmountCents)
  const now = new Date();
  const bookingStart = new Date(now.getTime() + clampInt(hoursBeforeBooking, 0, 720) * 3_600_000);
  const result = evaluateCancellationFee(policy, bookingStart, now, 5000);

  const feeAmount = result.feeCents / 100;

  return {
    feeAmount,
    feePercentage: result.feePercentage,
    formatted: `$${feeAmount.toFixed(2)}`,
    tierId: `${result.matchedTier.hoursBefore}h`,
  };
}

export interface KioskDemoResult {
  resolved: {
    defaultView: string;
    blockDensity: string;
    colorCoding: string;
    showWalkInSidebar: boolean;
    autoLockMinutes: number;
    dayStartHour: number;
    dayEndHour: number;
  };
  viewLabel: string;
  capabilities: {
    dragAndDrop: boolean;
    scheduleMap: boolean;
    resizable: boolean;
    offHoursDimming: boolean;
  };
}

export async function fetchKioskDemo(viewType: string): Promise<KioskDemoResult> {
  // KioskViewType = "day" | "3day" | "week"
  const safeViewType = (["day", "3day", "week"].includes(viewType) ? viewType : "day") as KioskSettings["defaultView"];

  const partial: Partial<KioskSettings> = {
    defaultView: safeViewType,
    showWalkInSidebar: true,
    blockDensity: "standard",
    colorCoding: "status",
    autoLockMinutes: 5,
  };

  const resolved = resolveKioskSettings(partial);

  const viewLabels: Record<string, string> = {
    day: "Single-day schedule view",
    "3day": "3-day rolling view",
    week: "Full week overview",
  };

  return {
    resolved,
    viewLabel: viewLabels[safeViewType],
    capabilities: {
      dragAndDrop: true,
      scheduleMap: true,
      resizable: false,
      offHoursDimming: true,
    },
  };
}

// ---------------------------------------------------------------------------
// Resource Booking Actions
// ---------------------------------------------------------------------------

export interface ResourceSlotResult {
  startTime: string;
  endTime: string;
  localStart: string;
  localEnd: string;
  availableCount: number;
  totalCapacity: number;
  availableResources: { resourceId: string; resourceName: string; resourceType: string; remainingCapacity: number }[];
}

/**
 * Fetch available resource slots for the restaurant pool, filtered by party size.
 *
 * @param dateISO - The date to compute slots for (YYYY-MM-DD)
 * @param partySize - Minimum table capacity required
 * @param timezone - Customer IANA timezone for local time formatting
 */
export async function fetchResourceSlots(
  dateISO: string,
  partySize: number,
  timezone: string,
): Promise<ResourceSlotResult[]> {
  const { start: dayStart, end: dayEnd } = buildDayRange(safeDate(dateISO));

  const resources = getResourcePool();

  const slots: ResourceSlot[] = getResourceAvailableSlots(
    resources,
    { start: dayStart, end: dayEnd },
    safeTimezone(timezone),
    {
      duration: 90,
      slotInterval: 30,
      minCapacity: clampInt(partySize, 1, 8),
    },
  );

  return slots.map((s) => ({
    startTime: s.startTime,
    endTime: s.endTime,
    localStart: s.localStart,
    localEnd: s.localEnd,
    availableCount: s.availableResources.length,
    totalCapacity: s.availableResources.reduce((sum, r) => sum + r.remainingCapacity, 0),
    availableResources: s.availableResources,
  }));
}

export interface ResourceAssignmentDemoResult {
  success: boolean;
  resourceId?: string;
  resourceName?: string;
  strategy: string;
  reason?: string;
  error?: string;
  errorCode?: string;
}

/**
 * Fetch a resource assignment for the given time window, party size, and strategy.
 *
 * @param startISO - Slot start ISO string
 * @param endISO - Slot end ISO string
 * @param partySize - Party size for capacity matching
 * @param strategy - Assignment strategy
 */
export async function fetchResourceAssignment(
  startISO: string,
  endISO: string,
  requestedSize: number,
  strategy: ResourceAssignmentStrategy,
): Promise<ResourceAssignmentDemoResult> {
  const partySize = clampInt(requestedSize, 1, 8);
  const start = new Date(readText(startISO));
  const end = new Date(readText(endISO));
  if (!(start < end)) {
    return { success: false, strategy, error: "Unable to assign a table at this time." };
  }

  const resources = getResourcePool();
  const pastCounts = getResourceBookingCounts(resources);

  try {
    const result = assignResource(resources, start, end, {
      requestedCapacity: partySize,
      strategy,
      pastCounts,
    });

    const strategyLabels: Record<string, string> = {
      best_fit: "Smallest table that fits the party",
      first_available: "First free table in floor order",
      largest_first: "Largest table available",
      round_robin: "Table with the fewest bookings",
    };

    return {
      success: true,
      resourceId: result.resourceId,
      resourceName: result.resourceName,
      strategy,
      reason: strategyLabels[strategy] ?? result.reason,
    };
  } catch (err: unknown) {
    const errorMessages: Record<string, string> = {
      no_matching_type: "No tables of this type exist in the restaurant.",
      no_capacity: `No tables can seat a party of ${partySize}.`,
      all_booked: "All eligible tables are booked at this time.",
    };
    if (!(err instanceof ResourceUnavailableError)) throw err;
    const code = err.reason;
    return {
      success: false,
      strategy,
      error: errorMessages[code],
      errorCode: code,
    };
  }
}

export interface ResourcePoolSummaryResult {
  totalResources: number;
  availableResources: number;
  utilizationPercent: number;
  /** Local start of the busiest slot, which the other figures describe. Absent on closed days. */
  peakLocalStart?: string;
  byType: Record<string, { total: number; available: number }>;
  slots: {
    localStart: string;
    availableResources: number;
    utilizationPercent: number;
  }[];
}

/**
 * Fetch a pool utilization summary for the restaurant for an entire service day.
 *
 * @param dateISO - The date (YYYY-MM-DD)
 * @param timezone - Customer IANA timezone for local time formatting
 */
export async function fetchResourcePoolSummary(
  dateISO: string,
  timezone: string,
): Promise<ResourcePoolSummaryResult> {
  const { start: dayStart, end: dayEnd } = buildDayRange(safeDate(dateISO));

  const resources = getResourcePool();

  const summaries: ResourcePoolSummary[] = getResourcePoolSummary(
    resources,
    { start: dayStart, end: dayEnd },
    safeTimezone(timezone),
    { duration: 90, slotInterval: 30 },
  );

  if (summaries.length === 0) {
    return {
      totalResources: resources.length,
      availableResources: resources.length,
      utilizationPercent: 0,
      byType: {},
      slots: [],
    };
  }

  // Every figure describes the same moment: the busiest slot of the day
  const peak = summaries.reduce((a, b) => (b.availableResources < a.availableResources ? b : a));

  return {
    totalResources: peak.totalResources,
    availableResources: peak.availableResources,
    utilizationPercent: peak.utilizationPercent,
    peakLocalStart: peak.localStart,
    byType: peak.byType,
    slots: summaries.map((s) => ({
      localStart: s.localStart,
      availableResources: s.availableResources,
      utilizationPercent: s.utilizationPercent,
    })),
  };
}

// ---------------------------------------------------------------------------
// Slot Release Action
// ---------------------------------------------------------------------------

export interface SlotReleaseDemoResult {
  strategy: string;
  totalSlots: number;
  releasedSlots: number;
  hiddenSlots: number;
  discountedSlots: number;
  slots: Array<{
    startTime: string;
    endTime: string;
    localStart: string;
    discountPercent?: number;
  }>;
}

/**
 * Demo action for the Slot Release strategies.
 *
 * Gets all available slots for the day using barber data, converts them to
 * raw `{start, end}` format, applies the selected strategy, and returns a
 * before/after comparison.
 *
 * @param dateISO - Date to compute slots for (YYYY-MM-DD)
 * @param strategy - Which release strategy to apply
 * @param config - Strategy-specific parameters
 */
export async function fetchSlotReleaseDemo(
  dateISO: string,
  strategy: "fill_earlier_first" | "rolling_window" | "discount_incentive",
  config: {
    threshold?: number;
    windowBoundary?: string;
    windowSize?: number;
    discountPercent?: number;
  },
): Promise<SlotReleaseDemoResult> {
  const { start: dayStart, end: dayEnd } = buildDayRange(safeDate(dateISO));
  const tz = BARBER_SHOP.timezone;
  const existingBookings = sampleBookings();

  // Compute all available slots for the day
  const allSlots = getAvailableSlots(
    AVAILABILITY_RULES,
    [],
    existingBookings,
    { start: dayStart, end: dayEnd },
    tz,
    { duration: 30 },
  );

  // Convert Slot[] to raw { start, end }[] for applySlotRelease
  const rawSlots = allSlots.map((s) => ({
    start: new Date(s.startTime),
    end: new Date(s.endTime),
  }));

  // Build the strategy config discriminated union
  let releaseConfig: SlotReleaseConfig;
  if (strategy === "fill_earlier_first") {
    const boundary = /^([01]\d|2[0-3]):[0-5]\d$/.test(config?.windowBoundary ?? "")
      ? config.windowBoundary!
      : "12:00";
    releaseConfig = {
      strategy: "fill_earlier_first",
      threshold: clampInt(config?.threshold ?? 50, 0, 100),
      windowBoundaries: [boundary],
    };
  } else if (strategy === "rolling_window") {
    releaseConfig = {
      strategy: "rolling_window",
      windowSize: clampInt(config?.windowSize ?? 24, 1, 720),
      unit: "hours",
    };
  } else {
    releaseConfig = {
      strategy: "discount_incentive",
      tiers: [
        {
          fillRateBelowPercent: 100,
          discountPercent: clampInt(config?.discountPercent ?? 20, 0, 100),
        },
      ],
      windowBoundaries: [],
    };
  }

  const now = new Date();
  const result = applySlotRelease(rawSlots, releaseConfig, existingBookings, tz, now);

  // Build the output slots array with discount info if applicable
  const outputSlots = result.slots.map((raw) => {
    const matchingSlot = allSlots.find((s) => s.startTime === raw.start.toISOString());
    const discountPercent = result.discountMap.get(raw.start.getTime());
    return {
      startTime: raw.start.toISOString(),
      endTime: raw.end.toISOString(),
      localStart: matchingSlot?.localStart ?? raw.start.toISOString(),
      ...(discountPercent !== undefined ? { discountPercent } : {}),
    };
  });

  const discountedSlots = [...result.discountMap.values()].filter((v) => v > 0).length;

  return {
    strategy,
    totalSlots: rawSlots.length,
    releasedSlots: result.slots.length,
    hiddenSlots: rawSlots.length - result.slots.length,
    discountedSlots,
    slots: outputSlots,
  };
}
