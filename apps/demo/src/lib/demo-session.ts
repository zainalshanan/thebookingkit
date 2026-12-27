/**
 * Per-visitor sandbox used in mock mode (no DATABASE_URL).
 *
 * The public demo lets anyone open the admin view, so bookings must never be
 * kept in shared server memory: every visitor would see the name, email and
 * phone number that everyone else typed in. Each visitor's changes live in
 * their own httpOnly cookie instead. That also survives serverless
 * deployments, where consecutive requests can land on different instances.
 *
 * The cookie is not signed, because editing it only changes the visitor's own
 * sandbox. A real app keeps bookings in the database (see data-access.ts).
 *
 * Server-only: import this from server actions, never from client components.
 */
import { cookies } from "next/headers";
import { getSeedBookings, type StoredBooking } from "./barber-data";
import { FIELD_LIMITS, SERVICES } from "./constants";

const COOKIE_NAME = "demo_bookings";
const MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
/** Browsers drop cookies above ~4096 bytes including name and attributes. */
const MAX_COOKIE_CHARS = 3800;

const STATUSES = new Set(["pending", "confirmed", "completed", "cancelled", "rejected", "no_show"]);

/** Cookie form of a booking. Keys are short because the cookie is size-limited. */
interface PackedBooking {
  i: string;
  /** Service slug */
  v: string;
  /** Start, epoch ms */
  t: number;
  s: string;
  n: string;
  e: string;
  p?: string;
  o?: string;
  r?: Record<string, string>;
  /** Created at, epoch ms */
  c: number;
}

interface Sandbox {
  /** Status changes made to the seed bookings, by booking id */
  seedStatus: Record<string, string>;
  /** Bookings this visitor made, oldest first */
  own: PackedBooking[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max;
}

function isPackedBooking(value: unknown): value is PackedBooking {
  if (!isRecord(value)) return false;
  return (
    isText(value.i, 40) &&
    SERVICES.some((s) => s.slug === value.v) &&
    typeof value.t === "number" &&
    !Number.isNaN(new Date(value.t).getTime()) &&
    typeof value.c === "number" &&
    !Number.isNaN(new Date(value.c).getTime()) &&
    typeof value.s === "string" &&
    STATUSES.has(value.s) &&
    isText(value.n, FIELD_LIMITS.name) &&
    isText(value.e, FIELD_LIMITS.email) &&
    (value.p === undefined || isText(value.p, FIELD_LIMITS.phone)) &&
    (value.o === undefined || isText(value.o, FIELD_LIMITS.notes)) &&
    (value.r === undefined ||
      (isRecord(value.r) && Object.values(value.r).every((a) => isText(a, FIELD_LIMITS.answer))))
  );
}

/**
 * Decode a sandbox cookie. Anything malformed is ignored rather than thrown,
 * since visitors can put whatever they like in it.
 *
 * @param raw - Cookie value, if present
 */
export function decodeSandbox(raw: string | undefined): Sandbox {
  const empty: Sandbox = { seedStatus: {}, own: [] };
  if (!raw) return empty;
  try {
    const data: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (!isRecord(data)) return empty;
    const seedStatus = isRecord(data.seedStatus)
      ? Object.fromEntries(
          Object.entries(data.seedStatus).filter(
            (entry): entry is [string, string] =>
              typeof entry[1] === "string" && STATUSES.has(entry[1]),
          ),
        )
      : {};
    return { seedStatus, own: Array.isArray(data.own) ? data.own.filter(isPackedBooking) : [] };
  } catch {
    return empty;
  }
}

/**
 * Encode a sandbox for the cookie, dropping the oldest bookings if it would
 * exceed the browser's cookie size limit.
 *
 * @param sandbox - Sandbox to store
 */
export function encodeSandbox(sandbox: Sandbox): string {
  const own = [...sandbox.own];
  for (;;) {
    const value = Buffer.from(JSON.stringify({ ...sandbox, own }), "utf8").toString("base64url");
    if (value.length <= MAX_COOKIE_CHARS || own.length <= 1) return value;
    own.shift();
  }
}

async function readSandbox(): Promise<Sandbox> {
  return decodeSandbox((await cookies()).get(COOKIE_NAME)?.value);
}

async function writeSandbox(sandbox: Sandbox): Promise<void> {
  (await cookies()).set(COOKIE_NAME, encodeSandbox(sandbox), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: MAX_AGE_SECONDS,
    path: "/",
  });
}

function unpack(b: PackedBooking): StoredBooking {
  const service = SERVICES.find((s) => s.slug === b.v) ?? SERVICES[0];
  const startsAt = new Date(b.t);
  return {
    id: b.i,
    service,
    startsAt,
    endsAt: new Date(startsAt.getTime() + service.duration * 60_000),
    status: b.s,
    customerName: b.n,
    customerEmail: b.e,
    customerPhone: b.p,
    notes: b.o,
    responses: b.r,
    createdAt: new Date(b.c),
  };
}

/** Get the sample bookings plus everything the current visitor has changed. */
export async function getSandboxBookings(): Promise<StoredBooking[]> {
  const sandbox = await readSandbox();
  const seeds = getSeedBookings().map((b) => ({
    ...b,
    status: Object.hasOwn(sandbox.seedStatus, b.id) ? sandbox.seedStatus[b.id] : b.status,
  }));
  return [...seeds, ...sandbox.own.map(unpack)].sort(
    (a, b) => a.startsAt.getTime() - b.startsAt.getTime(),
  );
}

/**
 * Add a booking to the current visitor's sandbox.
 *
 * @param booking - Validated booking
 */
export async function addSandboxBooking(
  booking: Omit<StoredBooking, "id" | "createdAt">,
): Promise<StoredBooking> {
  const sandbox = await readSandbox();
  const lastNumber = [...getSeedBookings().map((b) => b.id), ...sandbox.own.map((b) => b.i)]
    .map((id) => Number(id.split("-").pop()))
    .reduce((max, n) => (Number.isFinite(n) ? Math.max(max, n) : max), 0);
  const packed: PackedBooking = {
    i: `demo-bk-${String(lastNumber + 1).padStart(3, "0")}`,
    v: booking.service.slug,
    t: booking.startsAt.getTime(),
    s: booking.status,
    n: booking.customerName,
    e: booking.customerEmail,
    p: booking.customerPhone,
    o: booking.notes,
    r: booking.responses,
    c: Date.now(),
  };
  await writeSandbox({ ...sandbox, own: [...sandbox.own, packed] });
  return unpack(packed);
}

/**
 * Change a booking's status in the current visitor's sandbox.
 *
 * @param id - Booking id
 * @param from - Status the booking must currently have
 * @param to - New status
 * @returns Whether the booking was found in the expected status
 */
export async function updateSandboxStatus(id: string, from: string, to: string): Promise<boolean> {
  const current = (await getSandboxBookings()).find((b) => b.id === id);
  if (!current || current.status !== from) return false;

  const sandbox = await readSandbox();
  const own = sandbox.own.map((b) => (b.i === id ? { ...b, s: to } : b));
  const seedStatus = sandbox.own.some((b) => b.i === id)
    ? sandbox.seedStatus
    : { ...sandbox.seedStatus, [id]: to };
  await writeSandbox({ seedStatus, own });
  return true;
}
