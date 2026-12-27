import { describe, it, expect, vi, afterEach } from "vitest";
import { StrictMode } from "react";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { format } from "date-fns";
import { AdminScheduleView, type ScheduleBooking } from "../components/admin-schedule-view.js";
import { KioskCalendar, type KioskEvent } from "../components/kiosk-calendar.js";
import { KioskSettingsPanel, type KioskSettingsValues } from "../components/kiosk-settings-panel.js";
import { KioskShell } from "../components/kiosk-shell.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const DAY = new Date(2026, 2, 11); // a Wednesday

const event = (over: Partial<KioskEvent> = {}): KioskEvent => ({
  id: "e1",
  title: "Booking",
  customerName: "Jane",
  serviceName: "Cut",
  startsAt: new Date(2026, 2, 11, 10),
  endsAt: new Date(2026, 2, 11, 11),
  status: "confirmed",
  source: "online",
  ...over,
});

describe("KioskCalendar", () => {
  it.each([24, 25, NaN])("survives dayEndHour=%s", (dayEndHour) => {
    expect(() =>
      render(<KioskCalendar events={[event()]} date={DAY} dayStartHour={8} dayEndHour={dayEndHour} />),
    ).not.toThrow();
    expect(screen.getByText("Jane — Cut")).toBeInTheDocument();
  });

  it("shows the evening up to midnight for dayEndHour=24", () => {
    const { container } = render(<KioskCalendar events={[]} date={DAY} dayStartHour={8} dayEndHour={24} />);
    const hours = [...container.querySelectorAll(".rbc-time-gutter .rbc-timeslot-group")].map((el) => el.textContent);
    expect(hours).toHaveLength(16);
    expect(hours.at(-1)).toBe("11:00 PM");
  });

  it("colors blocks per service in event_type mode", () => {
    render(
      <KioskCalendar
        date={DAY}
        colorMode="event_type"
        events={[
          event(),
          event({ id: "e2", customerName: "Kim", status: "pending" }),
          event({ id: "e3", customerName: "Lee", serviceName: "Dye" }),
        ]}
      />,
    );
    const color = (name: string) => (screen.getByText(name).closest(".rbc-event") as HTMLElement).style.backgroundColor;
    expect(color("Kim — Cut")).toBe(color("Jane — Cut"));
    expect(color("Lee — Dye")).not.toBe(color("Jane — Cut"));
  });

  it("starts the week grid on the day the heading says", () => {
    const { container } = render(<KioskCalendar events={[]} date={DAY} defaultView="week" weekStartsOn={1} />);
    expect(screen.getByRole("heading", { name: "Mar 9 – Mar 15, 2026" })).toBeInTheDocument();
    expect(container.querySelector(".rbc-time-header .rbc-header")).toHaveTextContent("09 Mon");
  });

  it("notifies the parent once per navigation and never while rendering", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const onDateChange = vi.fn();
    render(
      <StrictMode>
        <KioskCalendar events={[]} onDateChange={onDateChange} />
      </StrictMode>,
    );
    fireEvent.click(screen.getByLabelText("Next"));
    expect(onDateChange).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
  });

  it("ignores arrow keys typed into a field", () => {
    const onDateChange = vi.fn();
    render(
      <>
        <input aria-label="Notes" />
        <KioskCalendar events={[]} date={DAY} onDateChange={onDateChange} />
      </>,
    );
    fireEvent.keyDown(screen.getByLabelText("Notes"), { key: "ArrowLeft" });
    expect(onDateChange).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(onDateChange).toHaveBeenCalledTimes(1);
  });

  it("shows live data and the right currency in the open popover", () => {
    const { rerender } = render(
      <KioskCalendar events={[event({ priceCents: 3000, currency: "JPY" })]} date={DAY} />,
    );
    fireEvent.click(screen.getByText("Jane — Cut"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Confirmed");
    expect(screen.getByRole("dialog")).toHaveTextContent("¥3,000");
    rerender(<KioskCalendar events={[event({ status: "cancelled" })]} date={DAY} />);
    expect(screen.getByRole("dialog")).toHaveTextContent("Cancelled");
    rerender(<KioskCalendar events={[]} date={DAY} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("recovers when the resource shown in week view disappears", () => {
    const resources = [
      { id: "a", title: "Al" },
      { id: "b", title: "Bo" },
      { id: "c", title: "Cy" },
    ];
    const events = [event({ resourceId: "b" })];
    const p = { events, date: DAY, defaultView: "week" as const };
    const { rerender } = render(<KioskCalendar {...p} resources={resources} />);
    rerender(<KioskCalendar {...p} resources={resources.slice(1)} />);
    expect(screen.getByRole("tab", { name: "Bo" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Jane — Cut")).toBeInTheDocument();
  });

  it("filters by a resource whose id is 0", () => {
    render(
      <KioskCalendar
        date={DAY}
        defaultView="week"
        resources={[
          { id: 0, title: "Al" },
          { id: 1, title: "Bo" },
        ]}
        events={[event({ resourceId: 0 }), event({ id: "e2", customerName: "Kim", resourceId: 1 })]}
      />,
    );
    expect(screen.getByText("Jane — Cut")).toBeInTheDocument();
    expect(screen.queryByText("Kim — Cut")).toBeNull();
  });

  it("shows the requested price and notes on blocks", () => {
    render(
      <KioskCalendar
        date={DAY}
        events={[event({ priceCents: 2500, notes: "VIP" })]}
        showFields={{ status: true, price: true, notes: true }}
      />,
    );
    expect(screen.getByText("Jane — Cut — Confirmed — $25.00 — VIP")).toBeInTheDocument();
  });

  it("applies slotHeight", () => {
    const { container } = render(<KioskCalendar events={[]} date={DAY} slotHeight={80} />);
    expect(
      (container.querySelector(".tbk-kiosk-calendar") as HTMLElement).style.getPropertyValue("--tbk-slot-height"),
    ).toBe("80px");
  });
});

describe("AdminScheduleView", () => {
  const booking = (over: Partial<ScheduleBooking> = {}): ScheduleBooking => ({
    id: "b1",
    title: "Booking",
    customerName: "Jane",
    customerEmail: "j@e.co",
    startsAt: new Date(),
    endsAt: new Date(Date.now() + 3600_000),
    status: "confirmed",
    eventTitle: "Cut",
    ...over,
  });

  it("tells the user which period is on screen", () => {
    render(<AdminScheduleView bookings={[]} defaultView="month" />);
    expect(screen.getByRole("heading", { name: format(new Date(), "MMMM yyyy") })).toBeInTheDocument();
  });

  it("moves one day at a time in day view", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 2, 11, 9));
    render(<AdminScheduleView bookings={[]} defaultView="day" />);
    fireEvent.click(screen.getByLabelText("Next"));
    expect(screen.getByRole("heading", { name: "Thursday, Mar 12, 2026" })).toBeInTheDocument();
  });

  it("opens, refreshes and closes the detail popover", () => {
    const { rerender } = render(<AdminScheduleView bookings={[booking()]} defaultView="month" />);
    fireEvent.click(screen.getByText("Jane — Cut"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Confirmed");
    rerender(<AdminScheduleView bookings={[booking({ status: "no_show" })]} defaultView="month" />);
    expect(screen.getByRole("dialog")).toHaveTextContent("No Show");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("KioskSettingsPanel", () => {
  const settings: KioskSettingsValues = {
    defaultView: "day",
    blockDensity: "standard",
    colorCoding: "status",
    dayStartHour: 8,
    dayEndHour: 18,
    autoLockMinutes: 5,
    showWalkInSidebar: true,
    fields: {
      customerName: true,
      customerEmail: false,
      customerPhone: false,
      serviceName: true,
      bookingStatus: true,
      price: false,
      location: false,
      notes: false,
    },
  };
  const props = { settings, isOpen: true, onClose: () => {}, onSave: async () => {} };

  it("discards cancelled edits and picks up settings loaded later", () => {
    const { rerender } = render(<KioskSettingsPanel {...props} />);
    fireEvent.change(screen.getByLabelText("Start Hour"), { target: { value: "10" } });
    rerender(<KioskSettingsPanel {...props} isOpen={false} />);
    rerender(<KioskSettingsPanel {...props} />);
    expect(screen.getByLabelText("Start Hour")).toHaveValue(8);
    rerender(<KioskSettingsPanel {...props} settings={{ ...settings, dayStartHour: 7 }} />);
    expect(screen.getByLabelText("Start Hour")).toHaveValue(7);
  });

  it("keeps edits when the parent re-renders with equal settings", () => {
    const { rerender } = render(<KioskSettingsPanel {...props} />);
    fireEvent.change(screen.getByLabelText("Start Hour"), { target: { value: "10" } });
    rerender(<KioskSettingsPanel {...props} settings={{ ...settings }} />);
    expect(screen.getByLabelText("Start Hour")).toHaveValue(10);
  });

  it.each([
    ["Start Hour", ""],
    ["End Hour", "6"],
    [/Auto-lock/, ""],
  ])("refuses to save an invalid %s", (label, value) => {
    const onSave = vi.fn();
    render(<KioskSettingsPanel {...props} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByText("Save Settings"));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("stays open and explains when saving fails", async () => {
    const onClose = vi.fn();
    render(<KioskSettingsPanel {...props} onClose={onClose} onSave={vi.fn().mockRejectedValue(new Error("Offline"))} />);
    fireEvent.click(screen.getByText("Save Settings"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("is a real modal: focus moves in, is trapped, Escape closes", () => {
    const onClose = vi.fn();
    render(<KioskSettingsPanel {...props} onClose={onClose} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog.contains(document.activeElement)).toBe(true);
    const last = screen.getByText("Cancel");
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByLabelText("Close settings"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("labels its selects", () => {
    render(<KioskSettingsPanel {...props} />);
    expect(screen.getByLabelText("Block Density")).toBeInTheDocument();
    expect(screen.getByLabelText("Color Coding")).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Default View" })).toBeInTheDocument();
  });
});

describe("KioskShell", () => {
  const lock = () => fireEvent.click(screen.getByLabelText("Lock kiosk"));
  const unlockWith = (pin: string) => {
    fireEvent.change(screen.getByLabelText("PIN"), { target: { value: pin } });
    fireEvent.click(screen.getByText("Unlock"));
  };

  it("makes the content behind the lock screen unreachable", () => {
    render(
      <KioskShell pin="1234">
        <button>Cancel booking</button>
      </KioskShell>,
    );
    lock();
    expect(screen.getByText("Cancel booking").closest("[inert]")).not.toBeNull();
    unlockWith("9999");
    expect(screen.getByRole("alert")).toHaveTextContent("Incorrect PIN");
    unlockWith("1234");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Cancel booking").closest("[inert]")).toBeNull();
  });

  it("keeps key presses on the lock screen away from the page behind", () => {
    const onKey = vi.fn();
    window.addEventListener("keydown", onKey);
    render(<KioskShell pin="1234">x</KioskShell>);
    lock();
    fireEvent.keyDown(screen.getByLabelText("PIN"), { key: "ArrowRight" });
    window.removeEventListener("keydown", onKey);
    expect(onKey).not.toHaveBeenCalled();
  });

  it.each(["12345678", "abc123"])("can be unlocked with the PIN %s", (pin) => {
    render(<KioskShell pin={pin}>x</KioskShell>);
    lock();
    expect(screen.getByLabelText("PIN")).not.toHaveAttribute("maxlength");
    unlockWith(pin);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("locks after the idle timeout, but not instantly on a bad value", () => {
    vi.useFakeTimers();
    const { rerender } = render(<KioskShell autoLockMinutes={NaN}>x</KioskShell>);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(<KioskShell autoLockMinutes={5}>x</KioskShell>);
    act(() => void vi.advanceTimersByTime(4 * 60_000));
    fireEvent.mouseDown(document.body);
    act(() => void vi.advanceTimersByTime(4 * 60_000));
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("treats scrolling a panel as activity", () => {
    vi.useFakeTimers();
    render(
      <KioskShell autoLockMinutes={1}>
        <div data-testid="panel" />
      </KioskShell>,
    );
    act(() => void vi.advanceTimersByTime(50_000));
    // scroll events do not bubble
    screen.getByTestId("panel").dispatchEvent(new Event("scroll", { bubbles: false }));
    act(() => void vi.advanceTimersByTime(50_000));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("releases a wake lock granted after unmount", async () => {
    const release = vi.fn().mockResolvedValue(undefined);
    let grant!: (v: unknown) => void;
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: { request: () => new Promise((r) => (grant = r)) },
    });
    const { unmount } = render(<KioskShell>x</KioskShell>);
    unmount();
    await act(async () => grant({ release }));
    delete (navigator as { wakeLock?: unknown }).wakeLock;
    expect(release).toHaveBeenCalled();
  });

  it("reports a fullscreen change once", async () => {
    const onFullscreenChange = vi.fn();
    const { container } = render(<KioskShell onFullscreenChange={onFullscreenChange}>x</KioskShell>);
    const shell = container.firstElementChild as HTMLElement;
    shell.requestFullscreen = async () => {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value: shell });
      document.dispatchEvent(new Event("fullscreenchange"));
    };
    fireEvent.click(screen.getByLabelText("Enter fullscreen"));
    await waitFor(() => expect(screen.getByLabelText("Exit fullscreen")).toBeInTheDocument());
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
    expect(onFullscreenChange.mock.calls).toEqual([[true]]);
  });
});
