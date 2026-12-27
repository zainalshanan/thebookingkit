/**
 * Regression tests for the server security audit: values that TypeScript's
 * literal types rule out, but that still arrive at runtime (DB rows, env vars,
 * request headers), must be denied rather than allowed by default.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertCustomerAccess,
  assertProviderOwnership,
  assertTenantScope,
  buildOrgBookingUrl,
  checkRateLimit,
  createWebhookEnvelope,
  ForbiddenError,
  generateApiKey,
  generateBookingToken,
  getRetryDelay,
  getRolePermissions,
  hashApiKey,
  isKeyExpired,
  matchWebhookSubscriptions,
  parseOrgBookingPath,
  resolveEffectiveSettings,
  resolvePayloadTemplate,
  roleHasPermission,
  SerializationRetryExhaustedError,
  signWebhookPayload,
  TenantAuthorizationError,
  validateExternalUrl,
  validateSlotQueryParams,
  verifyApiKey,
  verifyBookingToken,
  verifyWebhookSignature,
  withAuth,
  withSerializableRetry,
  type AuthAdapter,
  type AuthUser,
  type OrgPermission,
  type OrgRole,
  type WebhookPayload,
  type WebhookSubscription,
} from "../index.js";

const SECRET = "a-test-secret-that-is-long-enough";
const HOUR = 3_600_000;

function adapterFor(user: unknown): AuthAdapter {
  return {
    getCurrentUser: async () => user as AuthUser | null,
    getSession: async () => null,
    verifyToken: async (token) =>
      token === "good" ? { id: "t1", email: "t@example.com" } : null,
  };
}

const request = (headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/test", { headers });

describe("withAuth role checks fail closed", () => {
  async function statusFor(role: unknown, requiredRole: unknown) {
    const handler = vi.fn(async () => Response.json({ ok: true }));
    const response = await withAuth(
      adapterFor({ id: "u1", email: "u@example.com", role }),
      handler,
      { requiredRole: requiredRole as "admin" },
    )(request());
    expect(handler).toHaveBeenCalledTimes(response.status === 200 ? 1 : 0);
    return response.status;
  }

  it.each([
    ["customer", "owner"],
    ["customer", "Admin"],
    ["admin", "superadmin"],
    ["customer", ""],
    ["customer", "toString"],
  ])("role %s never satisfies the unknown requirement %j", async (role, required) => {
    expect(await statusFor(role, required)).toBe(403);
  });

  it.each(["constructor", "toString", "__proto__", "owner", "staff", "ADMIN"])(
    "unknown user role %s grants no more than customer",
    async (role) => {
      expect(await statusFor(role, "admin")).toBe(403);
      expect(await statusFor(role, "member")).toBe(403);
      // As in 0.5.0: apps with their own roles keep their customer-level routes
      expect(await statusFor(role, "customer")).toBe(200);
    },
  );

  it.each([undefined, null])("a user with role %s counts as a customer", async (role) => {
    expect(await statusFor(role, "customer")).toBe(200);
    expect(await statusFor(role, "member")).toBe(403);
  });

  it("honours the whole hierarchy", async () => {
    const roles = ["customer", "member", "provider", "admin"];
    for (const [i, role] of roles.entries()) {
      for (const [j, required] of roles.entries()) {
        expect(await statusFor(role, required)).toBe(i >= j ? 200 : 403);
      }
    }
  });
});

describe("withAuth request and error handling", () => {
  const user = { id: "u1", email: "u@example.com" };

  it.each(["bearer good", "BEARER good", "Bearer  good"])(
    "accepts the auth scheme case-insensitively: %j",
    async (authorization) => {
      const res = await withAuth(adapterFor(null), async (req) =>
        Response.json({ id: req.user.id }),
      )(request({ authorization }));
      expect(res.status).toBe(200);
    },
  );

  it("maps a tenant violation in the handler to 403, not 500", async () => {
    const res = await withAuth(adapterFor(user), async () => {
      assertTenantScope("org-b", "org-a");
      return Response.json({});
    })(request());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "FORBIDDEN" });
  });

  it("maps exhausted serialization retries to a retryable 409, not 500", async () => {
    const res = await withAuth(adapterFor(user), async () => {
      throw new SerializationRetryExhaustedError(3);
    })(request());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "SERIALIZATION_RETRY_EXHAUSTED" });
  });

  it("forwards the Next.js route context to the handler", async () => {
    const GET = withAuth(
      adapterFor(user),
      async (_req, ctx: { params: Promise<{ id: string }> }) =>
        Response.json(await ctx.params),
    );
    const res = await GET(request(), { params: Promise.resolve({ id: "bk-1" }) });
    expect(await res.json()).toEqual({ id: "bk-1" });
  });
});

describe("ownership assertions reject missing identities", () => {
  it.each([undefined, null, ""])("%j never matches itself", (missing) => {
    const value = missing as unknown as string;
    expect(() => assertProviderOwnership(value, value)).toThrow(ForbiddenError);
    expect(() => assertCustomerAccess(value, value)).toThrow(ForbiddenError);
    expect(() => assertTenantScope(value, value)).toThrow(TenantAuthorizationError);
  });
});

describe("assertCustomerAccess email comparison", () => {
  it.each([
    ["jane@x.com", "Jane@X.com"],
    ["JANE@x.com ", " jane@x.com"],
  ])("%j may open a booking made as %j", (user, customer) => {
    expect(() => assertCustomerAccess(user, customer)).not.toThrow();
  });

  it.each([
    ["  ", " "],
    ["", "   "],
    ["jane@x.com", undefined],
    [undefined, "jane@x.com"],
    ["jane@x.com", "jane@x.co"],
    ["jane@x.com", "ja ne@x.com"],
  ])("%j is denied a booking made as %j", (user, customer) => {
    expect(() => assertCustomerAccess(user as string, customer as string)).toThrow(ForbiddenError);
  });
});

describe("organization roles", () => {
  it("callers cannot widen a role by mutating the returned permissions", () => {
    getRolePermissions("member").push("manage:organization");
    expect(roleHasPermission("member", "manage:organization")).toBe(false);
  });

  it.each(["constructor", "__proto__", "superuser"])("unknown role %s has no permissions", (role) => {
    expect(getRolePermissions(role as OrgRole)).toEqual([]);
    expect(roleHasPermission(role as OrgRole, "manage:teams" as OrgPermission)).toBe(false);
  });
});

describe("resolveEffectiveSettings cascade", () => {
  it("unset (null/undefined) values fall through to the level above", () => {
    const resolved = resolveEffectiveSettings(
      { defaultBufferMinutes: 5, branding: { logoUrl: "logo.png" }, defaultBookingLimits: { maxPerDay: 4 } },
      {
        bufferMinutes: null as unknown as undefined,
        branding: { logoUrl: undefined, primaryColor: "#fff" },
        bookingLimits: { maxPerDay: undefined },
      },
      { bufferBefore: null as unknown as undefined },
    );
    expect(resolved.bufferMinutes).toBe(5);
    expect(resolved.branding).toEqual({ logoUrl: "logo.png", primaryColor: "#fff" });
    expect(resolved.bookingLimits).toEqual({ maxPerDay: 4 });
  });

  it("keeps the event type's after-buffer", () => {
    const resolved = resolveEffectiveSettings({ defaultBufferMinutes: 5 }, null, {
      bufferAfter: 30,
    });
    expect(resolved).toMatchObject({ bufferMinutes: 5, bufferBefore: 5, bufferAfter: 30 });
  });
});

describe("booking URLs", () => {
  it("a base URL with a trailing slash still produces a parseable path", () => {
    const url = buildOrgBookingUrl("acme", "smith", "consult", "https://example.com/");
    expect(url).toBe("https://example.com/acme/smith/consult");
    expect(parseOrgBookingPath(new URL(url).pathname)).not.toBeNull();
  });
});

describe("booking tokens", () => {
  const expires = () => new Date(Date.now() + HOUR);
  const encode = (s: string) => Buffer.from(s).toString("base64url");

  it("round-trips, and rejects expired or foreign tokens", () => {
    const expiresAt = expires();
    const token = generateBookingToken("bk-1", expiresAt, SECRET);
    expect(verifyBookingToken(token, SECRET)).toEqual({ bookingId: "bk-1", expiresAt });
    expect(verifyBookingToken(token, "other")).toBeNull();
    expect(
      verifyBookingToken(generateBookingToken("bk-1", new Date(Date.now() - 1000), SECRET), SECRET),
    ).toBeNull();
  });

  it("refuses to sign an invalid expiry", () => {
    expect(() => generateBookingToken("bk-1", new Date(NaN), SECRET)).toThrow(/expir/i);
  });

  it("rejects an already issued token whose expiry is not a date", async () => {
    const { createHmac } = await import("node:crypto");
    const sig = createHmac("sha256", SECRET).update("bk-1:NaN").digest("hex");
    expect(verifyBookingToken(encode(`bk-1:NaN:${sig}`), SECRET)).toBeNull();
  });

  it("refuses an empty secret on both sides", async () => {
    expect(() => generateBookingToken("bk-1", expires(), "")).toThrow(/secret/i);
    const { createHmac } = await import("node:crypto");
    const payload = `bk-1:${Date.now() + HOUR}`;
    const forged = encode(`${payload}:${createHmac("sha256", "").update(payload).digest("hex")}`);
    expect(verifyBookingToken(forged, "")).toBeNull();
  });

  it("refuses a booking ID that could never verify", () => {
    expect(() => generateBookingToken("a:b", expires(), SECRET)).toThrow(/booking ID/i);
    expect(() => generateBookingToken("", expires(), SECRET)).toThrow(/booking ID/i);
  });

  it("accepts exactly one encoding of a token", () => {
    const raw = Buffer.from(generateBookingToken("bk-1", expires(), SECRET), "base64url").toString();
    expect(verifyBookingToken(encode(`${raw}zz`), SECRET)).toBeNull();
    const cut = raw.lastIndexOf(":");
    expect(
      verifyBookingToken(encode(raw.slice(0, cut) + raw.slice(cut).toUpperCase()), SECRET),
    ).toBeNull();
  });
});

describe("webhook signatures", () => {
  const now = 1_710_000_000;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now * 1000);
  });
  afterEach(() => vi.useRealTimers());

  it("a missing or malformed signature header is a mismatch, not a crash", () => {
    const good = signWebhookPayload("body", SECRET, now);
    for (const signature of [null, undefined, "", "xyz", `${good}zz`, good.slice(2)]) {
      expect(verifyWebhookSignature("body", signature as string, now, SECRET)).toEqual({
        valid: false,
        reason: "signature_mismatch",
      });
    }
  });

  it("an unparseable tolerance does not disable replay protection", () => {
    const old = now - 86_400;
    expect(
      verifyWebhookSignature("body", signWebhookPayload("body", SECRET, old), old, SECRET, {
        toleranceSeconds: NaN,
      }),
    ).toEqual({ valid: false, reason: "timestamp_expired" });
  });

  it("rejects a NaN timestamp even when it was signed", () => {
    expect(
      verifyWebhookSignature("body", signWebhookPayload("body", SECRET, NaN), NaN, SECRET),
    ).toEqual({ valid: false, reason: "timestamp_expired" });
  });

  it("rejects signatures made with an empty secret", () => {
    expect(
      verifyWebhookSignature("body", signWebhookPayload("body", "", now), now, ""),
    ).toEqual({ valid: false, reason: "signature_mismatch" });
  });
});

describe("webhook payloads, matching and retries", () => {
  it("escapes every control character in template values", () => {
    const eventType = 'a\u0000\u0001\b\f\n\r\t\u001f"\\z';
    const envelope = createWebhookEnvelope("BOOKING_CREATED", {
      bookingId: "bk-1",
      eventType,
      startTime: "",
      endTime: "",
      organizer: { name: "", email: "" },
      attendees: [],
      status: "confirmed",
    });
    expect(JSON.parse(resolvePayloadTemplate('{"t":"{{eventType}}"}', envelope))).toEqual({
      t: eventType,
    });
  });

  it("renders a null value as an empty string", () => {
    const envelope = createWebhookEnvelope("BOOKING_CREATED", {
      eventType: null,
      organizer: {},
    } as unknown as WebhookPayload);
    expect(resolvePayloadTemplate('{"t":"{{eventType}}"}', envelope)).toBe('{"t":""}');
  });

  const sub = (id: string, organizationId?: string | null): WebhookSubscription => ({
    id,
    subscriberUrl: "https://example.com/hook",
    triggers: ["BOOKING_CREATED"],
    isActive: true,
    organizationId,
  });
  const ids = (subs: WebhookSubscription[]) => subs.map((s) => s.id);

  it("does not deliver one organization's booking to another", () => {
    const subs = [sub("a", "org-a"), sub("b", "org-b"), sub("global", null)];
    const match = (organizationId?: string | null) =>
      ids(matchWebhookSubscriptions(subs, "BOOKING_CREATED", { organizationId }));
    expect(match("org-a")).toEqual(["a", "global"]);
    expect(match(null)).toEqual(["global"]);
  });

  it("leaves callers that do not pass an organization scope unchanged", () => {
    const subs = [sub("a", "org-a"), sub("b", "org-b")];
    expect(ids(matchWebhookSubscriptions(subs, "BOOKING_CREATED", {}))).toEqual(["a", "b"]);
  });

  it("returns a number when no backoff schedule is configured", () => {
    expect(getRetryDelay(0, { maxRetries: 2, backoffSeconds: [] })).toBe(0);
  });
});

describe("validateExternalUrl", () => {
  it.each([
    "https://0.0.0.0/",
    "https://0/",
    "https://2130706433/",
    "https://0x7f.1/",
    "https://0177.0.0.1/",
    "https://100.64.0.1/",
    "https://100.127.255.255/",
    "https://192.0.0.192/",
    "https://198.18.0.1/",
    "https://224.0.0.1/",
    "https://255.255.255.255/",
    "https://localhost./",
    "https://foo.localhost/",
    "https://127.0.0.1./",
    "https://example.com@127.0.0.1/",
    "https://metadata.google.internal/",
    "https://metadata.google.internal./",
    "https://printer.local/",
    "https://redis/",
    "https://[::]/",
    "https://[::127.0.0.1]/",
    "https://[::ffff:0.0.0.0]/",
    "https://[::ffff:100.64.0.1]/",
    "https://[::ffff:172.16.0.1]/",
    "https://[fe80::1]/",
    "https://[fec0::1]/",
    "https://[ff02::1]/",
    "https://[fd00:ec2::254]/",
    "https://[64:ff9b::7f00:1]/",
    "https://[2002:7f00:1::]/",
    "https://[2001:0:7f00:1::]/",
  ])("blocks %s", (url) => {
    expect(() => validateExternalUrl(url, "webhook URL")).toThrow("not allowed");
  });

  it.each([
    "https://1.1.1.1/",
    "https://100.63.0.1/",
    "https://100.128.0.1/",
    "https://198.20.0.1/",
    "https://223.255.255.1/",
    "https://[2606:4700:4700::1111]/",
    "https://[2001:4860:4860::8888]/",
    "https://[::ffff:8.8.8.8]/",
    "https://example.com./",
    "https://localhost.example.com/",
    "https://internal.example.com/",
    "https://10.example.com/",
    "https://fd-app.example.com/",
  ])("allows %s", (url) => {
    expect(() => validateExternalUrl(url, "webhook URL")).not.toThrow();
  });
});

describe("API keys, rate limits and query validation", () => {
  it("a key hashed with an explicit secret can be verified with it", () => {
    const previous = process.env.THEBOOKINGKIT_API_KEY_SECRET;
    delete process.env.THEBOOKINGKIT_API_KEY_SECRET;
    try {
      const { key, hash } = generateApiKey("sk_test_", SECRET);
      expect(hash).toBe(hashApiKey(key, SECRET));
      expect(verifyApiKey(key, hash, SECRET)).toBe(true);
      expect(verifyApiKey(key, hash, "another-secret")).toBe(false);
    } finally {
      if (previous !== undefined) process.env.THEBOOKINGKIT_API_KEY_SECRET = previous;
    }
  });

  it("an unreadable expiry counts as expired", () => {
    expect(isKeyExpired(new Date("garbage"))).toBe(true);
  });

  it("a limit of 0 blocks the first request of a window too", () => {
    const { result } = checkRateLimit(null, 0);
    expect(result).toMatchObject({ allowed: false, remaining: 0 });
  });

  it("allows exactly `limit` requests per window", () => {
    let state = null;
    let allowed = 0;
    for (let i = 0; i < 10; i++) {
      const next = checkRateLimit(state, 3, 60_000 + i);
      state = next.newState;
      if (next.result.allowed) allowed++;
    }
    expect(allowed).toBe(3);
  });

  it("validates timezone and teamId", () => {
    const range = { start: "2026-03-15", end: "2026-04-15" };
    const fields = (params: Parameters<typeof validateSlotQueryParams>[0]) =>
      validateSlotQueryParams(params).errors.map((e) => e.field);
    expect(fields({ ...range, teamId: "'; DROP TABLE teams; --" })).toEqual(["teamId"]);
    expect(
      fields({ ...range, teamId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890", timezone: "Mars/Base" }),
    ).toEqual(["timezone"]);
  });
});

describe("withSerializableRetry", () => {
  const pgError = (code: string) => Object.assign(new Error("pg"), { code });

  it("retries a deadlock (40P01), including one wrapped by Drizzle", async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(pgError("40P01"))
      .mockRejectedValueOnce(new Error("Failed query", { cause: pgError("40P01") }))
      .mockResolvedValueOnce("ok");
    expect(await withSerializableRetry(fn, { baseDelayMs: 1 })).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("reports exhausted deadlock retries like serialization failures", async () => {
    const fn = vi.fn().mockRejectedValue(pgError("40P01"));
    await expect(
      withSerializableRetry(fn, { maxRetries: 1, baseDelayMs: 1 }),
    ).rejects.toThrow(SerializationRetryExhaustedError);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it.each([NaN, -1])("always runs the operation at least once (maxRetries %s)", async (maxRetries) => {
    expect(await withSerializableRetry(async () => "ok", { maxRetries })).toBe("ok");
  });

  it("terminates on a cyclic cause chain", async () => {
    const a = new Error("a");
    a.cause = new Error("b", { cause: a });
    await expect(withSerializableRetry(() => Promise.reject(a))).rejects.toBe(a);
  });
});
