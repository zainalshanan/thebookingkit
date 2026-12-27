import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, renderHook, waitFor } from "@testing-library/react";
import { BookingCalendar } from "../components/booking-calendar.js";
import { BreakBlockForm } from "../components/break-block-form.js";
import { OverrideManager } from "../components/override-manager.js";
import { PaymentHistory, type PaymentDisplayRecord } from "../components/payment-history.js";
import { BookingConfirmation } from "../components/booking-confirmation.js";
import { RecurringBookingPicker } from "../components/recurring-booking-picker.js";
import { useAvailability } from "../hooks/use-availability.js";

const ORIGINAL_TZ = process.env.TZ;

function setBrowserTimezone(tz: string) {
  process.env.TZ = tz;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

const BROWSER_TIMEZONES = [
  "UTC",
  "America/New_York",
  "Europe/Berlin",
  "Asia/Tokyo",
  "Pacific/Auckland",
];

describe.each(BROWSER_TIMEZONES)("calendar dates with a browser in %s", (tz) => {
  beforeEach(() => setBrowserTimezone(tz));

  it("really runs in the requested timezone", () => {
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(tz);
  });

  it("useAvailability requests the day the customer clicked", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ slots: [] }) });
    vi.stubGlobal("fetch", fetchMock);
    // react-day-picker hands back local midnight of the clicked cell
    const clicked = new Date(2026, 2, 10);
    const { result } = renderHook(() =>
      useAvailability({ providerId: "p1", date: clicked, timezone: tz }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(String(fetchMock.mock.calls[0][0])).toContain("date=2026-03-10");
  });

  it("useAvailability accepts a date-only (UTC midnight) Date", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ slots: [] }) });
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() =>
      useAvailability({ providerId: "p1", date: new Date("2026-03-10"), timezone: tz }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(String(fetchMock.mock.calls[0][0])).toContain("date=2026-03-10");
  });

  it.each([
    ["local midnight", () => new Date(2026, 2, 10)],
    ["UTC midnight", () => new Date("2026-03-10")],
    ["local noon", () => new Date(2026, 2, 10, 12)],
  ])("BookingCalendar enables exactly the available day (%s)", (_label, make) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 5, 12));
    render(<BookingCalendar onSelect={() => {}} availableDates={[make()]} />);
    expect(screen.getByRole("button", { name: /March 10th, 2026/ })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: /March 9th, 2026/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /March 11th, 2026/ })).toBeDisabled();
  });

  it("OverrideManager emits UTC midnight, the form the slot engine stores", () => {
    const onAdd = vi.fn();
    render(<OverrideManager overrides={[]} onAdd={onAdd} onRemove={() => {}} />);
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-03-10" } });
    fireEvent.click(screen.getByText("Add Override"));
    expect(onAdd.mock.calls[0][0].date.toISOString()).toBe("2026-03-10T00:00:00.000Z");
  });

  it("OverrideManager displays a stored override on its own day", () => {
    render(
      <OverrideManager
        overrides={[{ id: "1", date: new Date("2026-03-10T00:00:00Z"), isUnavailable: true }]}
        onAdd={() => {}}
        onRemove={() => {}}
      />,
    );
    expect(screen.getByText(/Mar 10, 2026/)).toBeInTheDocument();
  });

  it("BreakBlockForm 'Block rest of day' uses today's local date", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const hour of [1, 22]) {
      vi.setSystemTime(new Date(2026, 2, 10, hour, 15));
      const onSubmit = vi.fn().mockResolvedValue(undefined);
      const { unmount } = render(<BreakBlockForm onSubmit={onSubmit} />);
      fireEvent.click(screen.getByText("Block rest of day"));
      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      expect(onSubmit.mock.calls[0][0]).toMatchObject({
        date: "2026-03-10",
        startTime: `${String(hour).padStart(2, "0")}:15`,
      });
      unmount();
    }
  });

  it("PaymentHistory From/To filter is inclusive of the chosen local day", () => {
    const payment = (id: string, createdAt: Date): PaymentDisplayRecord => ({
      id,
      bookingId: `booking-${id}`,
      customerName: `Customer ${id}`,
      amountCents: 1000,
      currency: "USD",
      status: "succeeded",
      paymentType: "prepayment",
      refundAmountCents: 0,
      createdAt,
    });
    render(
      <PaymentHistory
        payments={[
          payment("before", new Date(2026, 2, 9, 23, 30)),
          payment("early", new Date(2026, 2, 10, 0, 30)),
          payment("late", new Date(2026, 2, 10, 23, 30)),
          payment("after", new Date(2026, 2, 11, 0, 30)),
        ]}
      />,
    );
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-03-10" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-03-10" } });
    expect(screen.queryByText("Customer before")).toBeNull();
    expect(screen.getByText("Customer early")).toBeInTheDocument();
    expect(screen.getByText("Customer late")).toBeInTheDocument();
    expect(screen.queryByText("Customer after")).toBeNull();
  });
});

describe("zones other than the browser's", () => {
  it("BookingCalendar uses the customer's timezone for 'today'", () => {
    setBrowserTimezone("America/New_York");
    vi.useFakeTimers();
    // 20:00 on Mar 10 in New York is already 09:00 on Mar 11 in Tokyo
    vi.setSystemTime(new Date("2026-03-11T00:00:00Z"));
    render(<BookingCalendar onSelect={() => {}} timezone="Asia/Tokyo" />);
    expect(screen.getByRole("button", { name: /March 10th, 2026/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /March 11th, 2026/ })).not.toBeDisabled();
  });

  it("BookingCalendar offers a day that is still open in the customer's timezone", () => {
    setBrowserTimezone("Asia/Tokyo");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-11T00:00:00Z"));
    render(<BookingCalendar onSelect={() => {}} timezone="America/New_York" />);
    expect(screen.getByRole("button", { name: /March 10th, 2026/ })).not.toBeDisabled();
  });

  it("BookingConfirmation shows date and time in the same timezone", () => {
    setBrowserTimezone("UTC");
    render(
      <BookingConfirmation
        eventTitle="Cut"
        duration={30}
        providerName="Al"
        // slot was computed for Tokyo; the customer then switched to New York
        slot={{
          startTime: "2026-03-10T01:00:00Z",
          endTime: "2026-03-10T01:30:00Z",
          localStart: "2026-03-10T10:00:00",
          localEnd: "2026-03-10T10:30:00",
        }}
        timezone="America/New_York"
        formData={{ name: "A", email: "a@b.co", responses: {} }}
        onConfirm={async () => ({ bookingId: "1" })}
      />,
    );
    expect(
      screen.getByText("Monday, March 9, 2026 at 9:00 PM (America/New_York)"),
    ).toBeInTheDocument();
  });

  it("RecurringBookingPicker can show sessions in the customer's timezone", () => {
    setBrowserTimezone("UTC");
    render(
      <RecurringBookingPicker
        timezone="Asia/Tokyo"
        occurrences={[
          {
            index: 0,
            startsAt: new Date("2026-03-10T20:00:00Z"),
            endsAt: new Date("2026-03-10T21:00:00Z"),
          },
        ]}
        onConfigChange={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(screen.getByText("Wed, Mar 11")).toBeInTheDocument();
    expect(screen.getByText(/5:00\sAM – 6:00\sAM/)).toBeInTheDocument();
  });

  it("PaymentHistory filters and displays dates in an explicit timezone", () => {
    setBrowserTimezone("UTC");
    render(
      <PaymentHistory
        timezone="America/New_York"
        payments={[
          {
            id: "1",
            bookingId: "b1",
            customerName: "Late payer",
            amountCents: 1000,
            currency: "USD",
            status: "succeeded",
            paymentType: "prepayment",
            refundAmountCents: 0,
            createdAt: new Date("2026-03-11T02:00:00Z"),
          },
        ]}
      />,
    );
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-03-10" } });
    expect(screen.getByText("Late payer")).toBeInTheDocument();
    expect(screen.getByText("3/10/2026")).toBeInTheDocument();
  });
});
