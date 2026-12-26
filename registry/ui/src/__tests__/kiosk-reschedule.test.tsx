import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";

// Pixel-based dragging cannot run in a DOM without layout, so replace the
// drag-and-drop wrapper and drive the handlers KioskCalendar gives it.
let calendar: any;
vi.mock("react-big-calendar/lib/addons/dragAndDrop", () => ({
  default: () => (props: any) => {
    calendar = props;
    return null;
  },
}));

const { KioskCalendar } = await import("../components/kiosk-calendar.js");

const at = (h: number) => new Date(2026, 2, 11, h);
const resources = [
  { id: "a", title: "Al" },
  { id: "b", title: "Bo" },
];
const booking = {
  id: "e1",
  title: "Booking",
  customerName: "Jane",
  serviceName: "Cut",
  startsAt: at(10),
  endsAt: at(11),
  status: "confirmed" as const,
  source: "online" as const,
  resourceId: "a",
};
const base = { events: [booking], resources, date: at(0) };
const drop = (start: Date, resourceId?: string) =>
  act(async () => {
    await calendar.onEventDrop({
      event: calendar.events[0],
      start,
      end: new Date(start.getTime() + 60_000),
      resourceId,
    });
  });

beforeEach(() => {
  calendar = undefined;
});

describe("KioskCalendar rescheduling", () => {
  it("stages, then commits once with the original duration", async () => {
    let finish!: () => void;
    const onRescheduleConfirm = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const onRescheduleCancel = vi.fn();
    render(
      <KioskCalendar {...base} rescheduleMode onRescheduleConfirm={onRescheduleConfirm} onRescheduleCancel={onRescheduleCancel} />,
    );
    await drop(at(14), "b");
    expect(screen.getByRole("alert")).toHaveTextContent(/Move Jane from 10:00.AM to 2:00.PM \(Bo\)/);
    act(() => {
      screen.getByText("Confirm").click();
      screen.getByText("Confirm").click();
    });
    expect(onRescheduleConfirm).toHaveBeenCalledTimes(1);
    expect(onRescheduleConfirm.mock.calls[0]).toEqual([
      expect.objectContaining({ eventId: "e1", newStart: at(14), newEnd: at(15), resourceId: "b" }),
      false,
    ]);
    // The move is already on its way to the server: Escape must not "cancel" it.
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onRescheduleCancel).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("snaps back and says why when the server refuses", async () => {
    render(
      <KioskCalendar {...base} rescheduleMode onRescheduleConfirm={vi.fn().mockRejectedValue(new Error("Slot taken"))} />,
    );
    await drop(at(14), "a");
    await act(async () => screen.getByText("Confirm").click());
    expect(screen.getByRole("alert")).toHaveTextContent("Slot taken");
    expect(calendar.events[0].start).toEqual(at(10));
  });

  it("only checks the same provider for conflicts in week view", async () => {
    const onConflictDetected = vi.fn();
    const onRescheduleConfirm = vi.fn().mockResolvedValue(undefined);
    render(
      <KioskCalendar
        {...base}
        defaultView="week"
        rescheduleMode
        onRescheduleConfirm={onRescheduleConfirm}
        onConflictDetected={onConflictDetected}
        existingBookings={[{ bookingId: "other", startsAt: at(14), endsAt: at(15), resourceId: "b" }]}
      />,
    );
    // react-big-calendar has no resource columns in week view
    await drop(at(14), undefined);
    await act(async () => screen.getByText("Confirm").click());
    expect(onConflictDetected).not.toHaveBeenCalled();
    expect(onRescheduleConfirm.mock.calls[0][0].resourceId).toBe("a");
  });

  it("treats a drop back on the same spot as no move in week view", async () => {
    render(<KioskCalendar {...base} defaultView="week" rescheduleMode onRescheduleConfirm={async () => {}} />);
    await drop(at(10), undefined);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not commit a stale override after the move was cancelled", async () => {
    let override!: () => void;
    const onRescheduleConfirm = vi.fn().mockResolvedValue(undefined);
    render(
      <KioskCalendar
        {...base}
        rescheduleMode
        onRescheduleConfirm={onRescheduleConfirm}
        onConflictDetected={(_c, force) => (override = force)}
        existingBookings={[{ bookingId: "other", startsAt: at(14), endsAt: at(15), resourceId: "a" }]}
      />,
    );
    await drop(at(14), "a");
    await act(async () => screen.getByText("Confirm").click());
    fireEvent.click(screen.getByText("Cancel"));
    await act(async () => override());
    expect(onRescheduleConfirm).not.toHaveBeenCalled();
  });

  it("shows failures of direct drops and resizes", async () => {
    render(
      <KioskCalendar
        {...base}
        onEventDrop={vi.fn().mockRejectedValue(new Error("Drop refused"))}
        onEventResize={vi.fn().mockRejectedValue(new Error("Resize refused"))}
      />,
    );
    await drop(at(14), "a");
    expect(screen.getByRole("alert")).toHaveTextContent("Drop refused");
    await act(async () => {
      await calendar.onEventResize({ event: calendar.events[0], start: at(10), end: at(12) });
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Resize refused");
  });
});
