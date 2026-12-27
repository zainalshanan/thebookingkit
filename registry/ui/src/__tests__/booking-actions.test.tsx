import { describe, it, expect, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { BookingConfirmation } from "../components/booking-confirmation.js";
import { BookingLifecycleActions } from "../components/booking-lifecycle-actions.js";
import { BookingManagementView } from "../components/booking-management-view.js";
import { BookingStatusBadge } from "../components/booking-status-badge.js";
import { RecurringBookingPicker } from "../components/recurring-booking-picker.js";
import { SeatsPicker } from "../components/seats-picker.js";
import { TimeSlotPicker } from "../components/time-slot-picker.js";

const slotAt = (h: string) => ({
  startTime: `2026-03-10T${h}:00:00Z`,
  endTime: `2026-03-10T${h}:30:00Z`,
  localStart: `2026-03-10T${h}:00:00`,
  localEnd: `2026-03-10T${h}:30:00`,
});

describe("BookingConfirmation", () => {
  const props = {
    eventTitle: "Cut",
    duration: 30,
    providerName: "Al",
    slot: slotAt("10"),
    timezone: "UTC",
    formData: { name: "Jane", email: "j@e.co", responses: {} },
  };

  it("can be confirmed again after a conflict once another slot is chosen", async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error("BOOKING_CONFLICT"));
    const { rerender } = render(<BookingConfirmation {...props} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm Booking" }));
    await screen.findByRole("alert");
    rerender(<BookingConfirmation {...props} slot={slotAt("11")} onConfirm={onConfirm} />);
    expect(screen.getByRole("button", { name: "Confirm Booking" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("recognises a conflict by error code", async () => {
    const err = Object.assign(new Error("Taken"), { code: "BOOKING_CONFLICT" });
    render(<BookingConfirmation {...props} onConfirm={vi.fn().mockRejectedValue(err)} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm Booking" }));
    expect(await screen.findByText(/no longer available/)).toBeInTheDocument();
  });

  it("does not invent a booking id", async () => {
    render(<BookingConfirmation {...props} onConfirm={async () => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm Booking" }));
    await screen.findByText("Booking Confirmed!");
    expect(screen.queryByText("Booking ID")).toBeNull();
  });

  it("confirms once on a double click", async () => {
    const onConfirm = vi.fn(() => new Promise<void>(() => {}));
    render(<BookingConfirmation {...props} onConfirm={onConfirm} />);
    const button = screen.getByRole("button", { name: "Confirm Booking" });
    act(() => {
      button.click();
      button.click();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe("BookingLifecycleActions", () => {
  it("offers the next actions after a pending booking is confirmed", async () => {
    const props = { bookingId: "b1", onConfirm: async () => {}, onCancel: async () => {} };
    const { rerender } = render(<BookingLifecycleActions {...props} status="pending" />);
    fireEvent.click(screen.getByText("Confirm"));
    await waitFor(() => expect(screen.queryByText("Processing...")).toBeNull());
    rerender(<BookingLifecycleActions {...props} status="confirmed" />);
    expect(screen.getByText("Cancel")).toBeInTheDocument();
  });

  it("resets when it is reused for another booking", async () => {
    const props = { status: "pending" as const, onConfirm: async () => {}, onReject: async () => {} };
    const { rerender } = render(<BookingLifecycleActions {...props} bookingId="b1" />);
    fireEvent.click(screen.getByText("Reject"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "for b1" } });
    rerender(<BookingLifecycleActions {...props} bookingId="b2" />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Confirm")).toBeInTheDocument();
  });

  it("keeps the typed reason when the action fails", async () => {
    const onCancel = vi.fn().mockRejectedValue(new Error("Server down"));
    render(<BookingLifecycleActions bookingId="b1" status="confirmed" onCancel={onCancel} />);
    fireEvent.click(screen.getByText("Cancel"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Sick today" } });
    fireEvent.click(screen.getByText("Confirm Cancellation"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Server down");
    expect(onCancel).toHaveBeenCalledWith("b1", "Sick today");
    expect(screen.getByRole("textbox")).toHaveValue("Sick today");
  });

  it("does not report a failure when only the success callback threw", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <BookingLifecycleActions
        bookingId="b1"
        status="pending"
        onConfirm={async () => {}}
        onSuccess={() => {
          throw new Error("toast broke");
        }}
      />,
    );
    fireEvent.click(screen.getByText("Confirm"));
    await waitFor(() => expect(screen.queryByText("Processing...")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    error.mockRestore();
  });
});

describe("BookingManagementView", () => {
  const booking = {
    bookingId: "b1",
    eventTitle: "Cut",
    providerName: "Al",
    startsAt: "2026-03-10T10:00:00Z",
    endsAt: "2026-03-10T10:30:00Z",
    timezone: "UTC",
    status: "confirmed" as const,
    customerName: "Jane",
    customerEmail: "j@e.co",
  };

  it("asks first, locks every action while cancelling, then confirms", async () => {
    let finish!: () => void;
    const onCancel = vi.fn(() => new Promise<void>((r) => (finish = r)));
    render(<BookingManagementView booking={booking} onCancel={onCancel} onReschedule={() => {}} />);
    fireEvent.click(screen.getByText("Cancel Booking"));
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog", { name: /cancel/i })).toBeInTheDocument();
    fireEvent.click(screen.getByText("Yes, Cancel Booking"));
    expect(screen.getByText("Cancelling...")).toBeDisabled();
    expect(screen.getByText("Reschedule")).toBeDisabled();
    await act(async () => finish());
    expect(screen.getByText("Booking Cancelled")).toBeInTheDocument();
  });

  it("dismisses the prompt with Escape", () => {
    render(<BookingManagementView booking={booking} onCancel={async () => {}} />);
    fireEvent.click(screen.getByText("Cancel Booking"));
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("does not show another booking as cancelled", async () => {
    const { rerender } = render(<BookingManagementView booking={booking} onCancel={async () => {}} />);
    fireEvent.click(screen.getByText("Cancel Booking"));
    fireEvent.click(screen.getByText("Yes, Cancel Booking"));
    await screen.findByText("Booking Cancelled");
    rerender(<BookingManagementView booking={{ ...booking, bookingId: "b2" }} onCancel={async () => {}} />);
    expect(screen.queryByText("Booking Cancelled")).toBeNull();
  });

  it("explains a no-show and a rescheduled booking in plain words", () => {
    const { rerender } = render(<BookingManagementView booking={{ ...booking, status: "no_show" }} />);
    expect(screen.getByText(/This booking is marked as a no-show/)).toBeInTheDocument();
    rerender(<BookingManagementView booking={{ ...booking, status: "rescheduled" }} />);
    expect(screen.getByText(/has been rescheduled/)).toBeInTheDocument();
  });
});

describe("BookingStatusBadge", () => {
  it("is plain text, not a live region per badge", () => {
    render(<BookingStatusBadge status="no_show" />);
    expect(screen.getByText("No Show")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("TimeSlotPicker", () => {
  it("shows a failed request as an error, not as a full day", () => {
    const onRetry = vi.fn();
    render(<TimeSlotPicker slots={[]} error={new Error("offline")} onRetry={onRetry} onSelect={() => {}} />);
    expect(screen.queryByText(/No times available/)).toBeNull();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Try Again"));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe("RecurringBookingPicker", () => {
  const count = () => screen.getByLabelText("Number of sessions") as HTMLInputElement;

  it("never reports NaN while the count is being retyped", () => {
    const onConfigChange = vi.fn();
    const onConfirm = vi.fn();
    render(<RecurringBookingPicker occurrences={[]} onConfigChange={onConfigChange} onConfirm={onConfirm} />);
    fireEvent.change(count(), { target: { value: "" } });
    expect(count().value).toBe("");
    fireEvent.change(count(), { target: { value: "10" } });
    expect(onConfigChange.mock.calls).toEqual([["weekly", 10]]);
    fireEvent.click(screen.getByText("Confirm 10 Sessions"));
    expect(onConfirm).toHaveBeenCalledWith("weekly", 10);
  });

  it("restores a valid count on blur and respects maxOccurrences from the start", () => {
    render(<RecurringBookingPicker maxOccurrences={3} occurrences={[]} onConfigChange={() => {}} onConfirm={() => {}} />);
    expect(count().value).toBe("3");
    fireEvent.change(count(), { target: { value: "" } });
    fireEvent.blur(count());
    expect(count().value).toBe("3");
  });

  it("asks for the initial occurrences so conflicts are visible before confirming", () => {
    const onConfigChange = vi.fn();
    render(<RecurringBookingPicker onConfigChange={onConfigChange} onConfirm={() => {}} />);
    expect(onConfigChange).toHaveBeenCalledWith("weekly", 4);
  });

  it("books a series once and reports failure", async () => {
    let fail!: (e: Error) => void;
    const onConfirm = vi.fn(() => new Promise<void>((_, rej) => (fail = rej)));
    render(<RecurringBookingPicker occurrences={[]} onConfigChange={() => {}} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByText("Confirm 4 Sessions"));
    fireEvent.click(screen.getByText("Booking..."));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await act(async () => fail(new Error("Series failed")));
    expect(screen.getByRole("alert")).toHaveTextContent("Series failed");
  });
});

describe("SeatsPicker", () => {
  it("reserves once while an async reservation is pending", async () => {
    let finish!: () => void;
    const onReserve = vi.fn(() => new Promise<void>((r) => (finish = r)));
    render(<SeatsPicker maxSeats={10} bookedSeats={4} onReserve={onReserve} />);
    fireEvent.click(screen.getByText("Reserve a Seat"));
    expect(screen.getByRole("button")).toBeDisabled();
    await act(async () => finish());
    expect(screen.getByRole("button")).not.toBeDisabled();
    expect(onReserve).toHaveBeenCalledTimes(1);
  });

  it("copes with an event that has no capacity", () => {
    const { container } = render(<SeatsPicker maxSeats={0} bookedSeats={0} onReserve={() => {}} />);
    expect((container.querySelector(".tbk-seats-fill") as HTMLElement).style.width).toBe("100%");
    expect(screen.getByText("Fully Booked")).toBeDisabled();
  });
});
