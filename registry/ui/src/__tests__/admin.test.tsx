import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { AvailabilityEditor, scheduleToRRules } from "../components/availability-editor.js";
import { BookingCalendar } from "../components/booking-calendar.js";
import { EmbedConfigurator } from "../components/embed-configurator.js";
import { OverrideManager } from "../components/override-manager.js";
import { QueueDisplay, type QueueDisplayEntry } from "../components/queue-display.js";
import { QueueManager, type QueueManagerEntry } from "../components/queue-manager.js";
import { TeamAssignmentEditor } from "../components/team-assignment-editor.js";
import { WalkInAnalytics } from "../components/walk-in-analytics.js";
import { WalkInToggle } from "../components/walk-in-toggle.js";
import { WebhookManager } from "../components/webhook-manager.js";
import { WorkflowBuilder } from "../components/workflow-builder.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AvailabilityEditor", () => {
  it.each([
    ["09:00", "17:00"],
    ["09:00", "19:00"],
    ["09:00", "23:30"],
  ])("'+ Add hours' after %s–%s adds a same-day, non-empty range", (startTime, endTime) => {
    const onChange = vi.fn();
    render(<AvailabilityEditor value={{ monday: [{ startTime, endTime }] }} onChange={onChange} />);
    fireEvent.click(screen.getAllByText("+ Add hours")[0]);
    const added = onChange.mock.calls[0][0].monday[1];
    // The engine reads end <= start as "until that time tomorrow" (up to 24h open).
    expect(added.endTime > added.startTime).toBe(true);
  });

  it("refuses to save empty or zero-length hours", () => {
    const onSave = vi.fn();
    render(
      <AvailabilityEditor
        value={{
          monday: [{ startTime: "", endTime: "17:00" }],
          tuesday: [{ startTime: "09:00", endTime: "09:00" }],
        }}
        onChange={() => {}}
        onSave={onSave}
      />,
    );
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    fireEvent.click(screen.getByText("Save Availability"));
    expect(onSave).not.toHaveBeenCalled();
  });

  it("still allows an overnight shift", () => {
    const onSave = vi.fn();
    const value = { friday: [{ startTime: "22:00", endTime: "02:00" }] };
    render(<AvailabilityEditor value={value} onChange={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByText("Save Availability"));
    expect(onSave).toHaveBeenCalledWith(value);
  });

  it("shows the real timezone when it is not in the common list", () => {
    render(
      <AvailabilityEditor value={{}} onChange={() => {}} timezone="America/Toronto" onTimezoneChange={() => {}} />,
    );
    expect(screen.getByLabelText("Provider timezone")).toHaveValue("America/Toronto");
  });

  it("does not repeat a day in the RRULE", () => {
    const r = { startTime: "09:00", endTime: "12:00" };
    expect(scheduleToRRules({ monday: [r, r], tuesday: [r] })).toEqual([
      { rrule: "FREQ=WEEKLY;BYDAY=MO,TU", ...r },
    ]);
  });
});

describe("BookingCalendar", () => {
  it("shows the real timezone when it is not in the common list", () => {
    render(<BookingCalendar onSelect={() => {}} timezone="Asia/Dubai" onTimezoneChange={() => {}} />);
    expect(screen.getByLabelText("Select timezone")).toHaveValue("Asia/Dubai");
  });

  it("does not navigate to past months", () => {
    render(<BookingCalendar onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: /previous month/i })).toHaveAttribute("aria-disabled", "true");
  });
});

describe("OverrideManager", () => {
  const noop = () => {};

  it("does not reorder the caller's array", () => {
    const overrides = Object.freeze([
      { id: "b", date: new Date("2026-03-11T00:00:00Z"), isUnavailable: true },
      { id: "a", date: new Date("2026-03-10T00:00:00Z"), isUnavailable: true },
    ]);
    render(<OverrideManager overrides={overrides as never} onAdd={noop} onRemove={noop} />);
    expect(overrides.map((o) => o.id)).toEqual(["b", "a"]);
    expect(screen.getAllByText(/Mar 1\d, 2026/)[0]).toHaveTextContent("Mar 10");
  });

  it("rejects custom hours that end before they start", () => {
    const onAdd = vi.fn();
    render(<OverrideManager overrides={[]} onAdd={onAdd} onRemove={noop} />);
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-03-10" } });
    fireEvent.click(screen.getByLabelText("Custom Hours"));
    fireEvent.change(screen.getByLabelText("Override end time"), { target: { value: "08:00" } });
    fireEvent.click(screen.getByText("Add Override"));
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("groups its radio buttons", () => {
    render(<OverrideManager overrides={[]} onAdd={noop} onRemove={noop} />);
    const [a, b] = screen.getAllByRole("radio") as HTMLInputElement[];
    expect(a.name).toBeTruthy();
    expect(a.name).toBe(b.name);
    expect(screen.getByRole("radiogroup", { name: "Override Type" })).toBeInTheDocument();
  });
});

describe("EmbedConfigurator", () => {
  const props = {
    eventTypes: [{ slug: "cut", title: "Cut" }],
    providerId: "p1",
    baseUrl: "https://book.example.com/",
  };
  const snippet = (c: HTMLElement) => c.querySelector(".tbk-embed-snippet code")!.textContent!;

  it("escapes values so they cannot break out of the attribute", () => {
    const { container } = render(
      <EmbedConfigurator
        {...props}
        providerId={'p"><img src=x onerror=alert(1)>'}
        eventTypes={[{ slug: 'x" onload="alert(1)', title: "X" }]}
      />,
    );
    const doc = new DOMParser().parseFromString(snippet(container), "text/html");
    const script = doc.querySelector("script")!;
    expect(doc.querySelector("img")).toBeNull();
    expect(script.getAttribute("onload")).toBeNull();
    expect(script.getAttribute("data-provider")).toBe('p"><img src=x onerror=alert(1)>');
  });

  it("does not double the slash after the base URL", () => {
    const { container } = render(<EmbedConfigurator {...props} />);
    expect(snippet(container)).toContain('src="https://book.example.com/embed/');
  });

  it("only ever emits a valid colour", () => {
    const { container } = render(<EmbedConfigurator {...props} />);
    fireEvent.change(screen.getByLabelText("Primary color hex value"), { target: { value: "#ff" } });
    expect(snippet(container)).toContain('data-color-primary="#6366f1"');
    fireEvent.change(screen.getByLabelText("Primary color hex value"), { target: { value: "#ff0000" } });
    expect(snippet(container)).toContain('data-color-primary="#ff0000"');
  });

  it("produces a snippet when event types load after mount", () => {
    const { container, rerender } = render(<EmbedConfigurator {...props} eventTypes={[]} />);
    rerender(<EmbedConfigurator {...props} />);
    expect(snippet(container)).toContain('data-event-type="cut"');
  });

  it("says so when copying is not possible", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    render(<EmbedConfigurator {...props} />);
    fireEvent.click(screen.getAllByText("Copy")[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent(/copy/i);
  });
});

describe("QueueManager", () => {
  const entry = (id: string, over: Partial<QueueManagerEntry> = {}): QueueManagerEntry => ({
    id,
    position: 1,
    customerName: `Customer ${id}`,
    serviceName: "Cut",
    durationMinutes: 30,
    estimatedWaitMinutes: 10,
    checkedInAt: new Date(2026, 2, 10, 9),
    status: "queued",
    ...over,
  });
  const card = (id: string) =>
    screen.getByText(`Customer ${id}`).closest(".tbk-queue-card") as HTMLElement;
  const handlers = () => ({
    onStartService: vi.fn().mockResolvedValue(undefined),
    onCompleteService: vi.fn().mockResolvedValue(undefined),
    onMarkNoShow: vi.fn().mockResolvedValue(undefined),
    onRemove: vi.fn().mockResolvedValue(undefined),
  });

  it("keeps each entry locked until its own action finishes", async () => {
    const pending: Array<() => void> = [];
    const onRemove = vi.fn(() => new Promise<void>((r) => pending.push(r)));
    render(<QueueManager {...handlers()} onRemove={onRemove} entries={[entry("a"), entry("b")]} />);
    fireEvent.click(within(card("a")).getByText("Remove"));
    fireEvent.click(within(card("b")).getByText("Remove"));
    expect(within(card("a")).getByText("Remove")).toBeDisabled();
    await act(async () => pending[1]());
    expect(within(card("a")).getByText("Remove")).toBeDisabled();
    expect(within(card("b")).getByText("Remove")).not.toBeDisabled();
  });

  it("shows why an action failed", async () => {
    render(
      <QueueManager
        {...handlers()}
        onStartService={vi.fn().mockRejectedValue(new Error("Already started"))}
        entries={[entry("a")]}
      />,
    );
    fireEvent.click(screen.getByText("Start Service"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Already started");
    expect(screen.getByText("Start Service")).not.toBeDisabled();
  });

  it("can complete every customer in service, not only the first", () => {
    const h = handlers();
    render(
      <QueueManager
        {...h}
        entries={[entry("a", { status: "in_service" }), entry("b", { status: "in_service" })]}
      />,
    );
    fireEvent.click(within(card("b")).getByText("Complete"));
    expect(h.onCompleteService).toHaveBeenCalledWith("b");
  });

  it("can be reordered without a mouse", async () => {
    const onReorder = vi.fn().mockRejectedValue(new Error("Reorder failed"));
    render(
      <QueueManager
        {...handlers()}
        onReorder={onReorder}
        entries={[entry("s", { status: "in_service" }), entry("a"), entry("b")]}
      />,
    );
    expect(screen.getByRole("button", { name: "Move Customer a up" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Move Customer b up" }));
    expect(onReorder).toHaveBeenCalledWith(["s", "b", "a"]);
    expect(await screen.findByRole("alert")).toHaveTextContent("Reorder failed");
  });
});

describe("QueueDisplay", () => {
  const e = (name: string): QueueDisplayEntry => ({
    id: name,
    position: 1,
    customerFirstName: name,
    serviceName: "Cut",
    estimatedWaitMinutes: 5,
    status: "queued",
  });

  it("keeps refreshing when the parent re-renders with inline props", async () => {
    vi.useFakeTimers();
    const refresh = vi.fn().mockResolvedValue([e("New")]);
    const ui = () => (
      <QueueDisplay entries={[e("Old")]} isAccepting onRefresh={() => refresh()} refreshInterval={30} />
    );
    const { rerender } = render(ui());
    for (let i = 0; i < 7; i++) {
      await act(() => vi.advanceTimersByTimeAsync(5000));
      rerender(ui());
    }
    expect(refresh).toHaveBeenCalledTimes(1);
    // and the refreshed queue is not thrown away for the unchanged initial prop
    expect(screen.getByText("New")).toBeInTheDocument();
    expect(screen.queryByText("Old")).toBeNull();
  });

  it("ignores a slow refresh that finishes after a newer one", async () => {
    vi.useFakeTimers();
    const resolvers: Array<(v: QueueDisplayEntry[]) => void> = [];
    render(
      <QueueDisplay
        entries={[]}
        isAccepting
        refreshInterval={10}
        onRefresh={() => new Promise((r) => resolvers.push(r))}
      />,
    );
    await act(() => vi.advanceTimersByTimeAsync(20000));
    await act(async () => resolvers[1]([e("Newer")]));
    await act(async () => resolvers[0]([e("Older")]));
    expect(screen.getByText("Newer")).toBeInTheDocument();
  });

  it("does not render the clock on the server (hydration mismatch)", () => {
    const html = renderToString(<QueueDisplay entries={[]} isAccepting />);
    expect(html).not.toMatch(/\d:\d\d/);
  });
});

describe("WalkInToggle", () => {
  it("shows why the switch did not move", async () => {
    render(<WalkInToggle isAccepting={false} onToggle={vi.fn().mockRejectedValue(new Error("No permission"))} />);
    fireEvent.click(screen.getByRole("switch"));
    expect(await screen.findByRole("alert")).toHaveTextContent("No permission");
    expect(screen.getByRole("switch")).not.toBeDisabled();
  });
});

describe("WalkInAnalytics", () => {
  it("charts late-night hours instead of dropping them", () => {
    render(
      <WalkInAnalytics
        totalBookings={4}
        data={{
          totalWalkIns: 4,
          averageWaitMinutes: 0,
          noShowCount: 0,
          noShowRate: 0,
          completedCount: 4,
          cancelledCount: 0,
          hourlyDistribution: { 1: 3, 23: 1 },
          dailyDistribution: { 1: 4 },
          walkInRatio: 1,
          averageServiceDuration: 0,
        }}
      />,
    );
    expect(screen.getByTitle("1:00 — 3 walk-ins")).toBeInTheDocument();
    expect(screen.getByTitle("23:00 — 1 walk-ins")).toBeInTheDocument();
  });
});

describe("TeamAssignmentEditor", () => {
  const props = {
    members: [
      { userId: "1", displayName: "Al Ray", role: "admin" as const, priority: 0, weight: 100, recentBookingCount: 0 },
    ],
    onStrategyChange: () => {},
    onMemberUpdate: () => {},
  };

  it("lets the admin pick the host when the strategy is fixed", () => {
    const onMemberUpdate = vi.fn();
    render(<TeamAssignmentEditor {...props} strategy="fixed" onMemberUpdate={onMemberUpdate} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Fixed host: Al Ray" }));
    expect(onMemberUpdate).toHaveBeenCalledWith("1", { isFixed: true });
  });

  it("shows a failed save", async () => {
    render(
      <TeamAssignmentEditor {...props} strategy="round_robin" onSave={vi.fn().mockRejectedValue(new Error("Nope"))} />,
    );
    fireEvent.click(screen.getByText("Save Configuration"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nope");
  });
});

describe("WebhookManager", () => {
  const open = () => fireEvent.click(screen.getByText("Add Webhook"));
  const url = () => screen.getByLabelText("Endpoint URL");
  const create = () => fireEvent.click(screen.getByText("Create Webhook"));

  it.each(["http://example.com/hook", "javascript:alert(1)", "not a url"])("rejects %s", (bad) => {
    const onCreate = vi.fn();
    render(<WebhookManager webhooks={[]} onCreate={onCreate} />);
    open();
    fireEvent.change(url(), { target: { value: bad } });
    fireEvent.click(screen.getByLabelText("Booking Created"));
    create();
    expect(onCreate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/https/i);
  });

  it("keeps the form, including the secret, when creation fails", async () => {
    render(<WebhookManager webhooks={[]} onCreate={vi.fn().mockRejectedValue(new Error("Limit reached"))} />);
    open();
    fireEvent.change(url(), { target: { value: "https://example.com/hook" } });
    fireEvent.change(screen.getByLabelText("Secret (optional)"), { target: { value: "whsec_1" } });
    fireEvent.click(screen.getByLabelText("Booking Created"));
    create();
    expect(await screen.findByRole("alert")).toHaveTextContent("Limit reached");
    expect(url()).toHaveValue("https://example.com/hook");
    expect(screen.getByLabelText("Secret (optional)")).toHaveValue("whsec_1");
  });

  it("creates once, closes on success and forgets the secret on cancel", async () => {
    const onCreate = vi.fn();
    render(<WebhookManager webhooks={[]} onCreate={onCreate} />);
    open();
    fireEvent.change(screen.getByLabelText("Secret (optional)"), { target: { value: "whsec_1" } });
    fireEvent.click(screen.getByText("Cancel"));
    open();
    expect(screen.getByLabelText("Secret (optional)")).toHaveValue("");
    fireEvent.change(url(), { target: { value: "https://example.com/hook" } });
    fireEvent.click(screen.getByLabelText("Booking Completed"));
    create();
    await waitFor(() => expect(screen.queryByText("Create Webhook")).toBeNull());
    expect(onCreate).toHaveBeenCalledWith({
      subscriberUrl: "https://example.com/hook",
      triggers: ["BOOKING_COMPLETED"],
      secret: undefined,
    });
  });
});

describe("WorkflowBuilder", () => {
  const a = {
    name: "A",
    trigger: "booking_created",
    actions: [{ type: "fire_webhook", config: { url: "https://a.example.com" } }],
  };
  const b = { ...a, name: "B", trigger: "payment_failed" };

  it("loads the workflow being edited when it changes", () => {
    const onSave = vi.fn();
    const { rerender } = render(<WorkflowBuilder initialValues={a} onSave={onSave} />);
    rerender(<WorkflowBuilder initialValues={b} onSave={onSave} />);
    expect(screen.getByLabelText("Workflow Name")).toHaveValue("B");
    expect(screen.getByLabelText("Trigger")).toHaveValue("payment_failed");
    fireEvent.click(screen.getByText("Save Workflow"));
    expect(onSave.mock.calls[0][0]).toMatchObject({ name: "B", trigger: "payment_failed" });
  });

  it("keeps edits when the parent re-renders with equal values", () => {
    const { rerender } = render(<WorkflowBuilder initialValues={{ ...a }} onSave={() => {}} />);
    fireEvent.change(screen.getByLabelText("Workflow Name"), { target: { value: "Edited" } });
    rerender(<WorkflowBuilder initialValues={{ ...a }} onSave={() => {}} />);
    expect(screen.getByLabelText("Workflow Name")).toHaveValue("Edited");
  });

  it("refuses an action the server would reject", () => {
    const onSave = vi.fn();
    render(<WorkflowBuilder onSave={onSave} />);
    fireEvent.change(screen.getByLabelText("Workflow Name"), { target: { value: "Mail" } });
    fireEvent.click(screen.getByText("Save Workflow"));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/Action 1/);
  });

  it("saves once while pending and shows a failure", async () => {
    let fail!: (e: Error) => void;
    const onSave = vi.fn(() => new Promise<void>((_, rej) => (fail = rej)));
    render(<WorkflowBuilder initialValues={a} onSave={onSave} />);
    fireEvent.click(screen.getByText("Save Workflow"));
    expect(screen.getByText("Saving...")).toBeDisabled();
    await act(async () => fail(new Error("Conflict")));
    expect(screen.getByRole("alert")).toHaveTextContent("Conflict");
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});
