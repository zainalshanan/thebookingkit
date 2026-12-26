import { describe, it, expect, vi, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useAvailability } from "../hooks/use-availability.js";
import { useProvider } from "../hooks/use-provider.js";

afterEach(() => vi.unstubAllGlobals());

const slot = (h: string) => ({
  startTime: `2026-03-10T${h}:00:00Z`,
  endTime: `2026-03-10T${h}:30:00Z`,
  localStart: `2026-03-10T${h}:00:00`,
  localEnd: `2026-03-10T${h}:30:00`,
});

describe("useAvailability", () => {
  const params = { providerId: "p1", timezone: "UTC" };

  it("stops loading when the date is cleared mid-request", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const { result, rerender } = renderHook(
      ({ date }: { date: Date | null }) => useAvailability({ ...params, date }),
      { initialProps: { date: new Date(2026, 2, 10) as Date | null } },
    );
    expect(result.current.isLoading).toBe(true);
    rerender({ date: null });
    expect(result.current.isLoading).toBe(false);
  });

  it("clears an old error when the date is cleared", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const { result, rerender } = renderHook(
      ({ date }: { date: Date | null }) => useAvailability({ ...params, date }),
      { initialProps: { date: new Date(2026, 2, 10) as Date | null } },
    );
    await waitFor(() => expect(result.current.error).not.toBeNull());
    rerender({ date: null });
    expect(result.current.error).toBeNull();
  });

  it("aborts and ignores a superseded request", async () => {
    const resolvers: Array<(v: unknown) => void> = [];
    const fetchMock = vi.fn(
      (_url: string, _init?: RequestInit) => new Promise((r) => resolvers.push(r)),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { result, rerender } = renderHook(
      ({ day }: { day: number }) =>
        useAvailability({ ...params, date: new Date(2026, 2, day) }),
      { initialProps: { day: 10 } },
    );
    rerender({ day: 11 });
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => resolvers[1]({ ok: true, json: async () => ({ slots: [slot("11")] }) }));
    await act(async () => resolvers[0]({ ok: true, json: async () => ({ slots: [slot("10")] }) }));
    expect(result.current.slots).toEqual([slot("11")]);
  });

  it("never exposes the previous day's slots under the new date", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ slots: [slot("10")] }) })
        .mockReturnValueOnce(new Promise(() => {})),
    );
    const seen: Array<{ day: number; slots: number; loading: boolean }> = [];
    const { result, rerender } = renderHook(
      ({ day }: { day: number }) => {
        const r = useAvailability({ ...params, date: new Date(2026, 2, day) });
        seen.push({ day, slots: r.slots.length, loading: r.isLoading });
        return r;
      },
      { initialProps: { day: 10 } },
    );
    await waitFor(() => expect(result.current.slots).toHaveLength(1));
    rerender({ day: 11 });
    expect(seen.filter((s) => s.day === 11 && (s.slots > 0 || !s.loading))).toEqual([]);
  });

  it("does not crash or refetch in a loop on an invalid or unstable Date", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ slots: [] }) });
    vi.stubGlobal("fetch", fetchMock);
    expect(() =>
      renderHook(() => useAvailability({ ...params, date: new Date("nope") })),
    ).not.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();

    const { rerender } = renderHook(() =>
      useAvailability({ ...params, date: new Date() }),
    );
    await act(async () => {});
    rerender();
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("useProvider", () => {
  const provider = { id: "1", userId: "u", displayName: "Al", timezone: "UTC" };

  it("loads the provider and signs out", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => provider })
        .mockResolvedValueOnce({ ok: true }),
    );
    const onLogout = vi.fn();
    const { result } = renderHook(() => useProvider({ onLogout }));
    await waitFor(() => expect(result.current.provider).toEqual(provider));
    await act(() => result.current.logout());
    expect(result.current.provider).toBeNull();
    expect(onLogout).toHaveBeenCalled();
  });

  it("does not claim to be signed out when the server refused", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => provider })
        .mockResolvedValueOnce({ ok: false, status: 500 }),
    );
    const onLogout = vi.fn();
    const { result } = renderHook(() => useProvider({ onLogout }));
    await waitFor(() => expect(result.current.provider).toEqual(provider));
    await act(async () => {
      await expect(result.current.logout()).rejects.toThrow(/sign out/i);
    });
    expect(result.current.provider).toEqual(provider);
    expect(result.current.error?.message).toMatch(/sign out/i);
    expect(onLogout).not.toHaveBeenCalled();
  });
});
