/**
 * What a component emits must be accepted by the core/server function that
 * consumes it. Every test here runs both sides for real.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import {
  computeDepositAmount,
  evaluateRoutingRules,
  generateEmbedSnippet,
  generateOccurrences,
  getAvailableSlots,
  getTeamSlots,
  resolveKioskSettings,
  validateBreakBlock,
  validateQuestionResponses,
  type AssignmentStrategy,
  type AvailabilityOverrideInput,
  type AvailabilityRuleInput,
  type BookingQuestion,
  type RecurringFrequency,
  type RoutingFormDefinition,
  type TeamMemberInput,
} from "@thebookingkit/core";
import {
  WEBHOOK_TRIGGERS,
  matchWorkflows,
  validateSlotQueryParams,
  validateWebhookSubscription,
  validateWorkflow,
  type WebhookTrigger,
  type WorkflowDefinition,
} from "@thebookingkit/server";
import { BookingQuestions } from "../components/booking-questions.js";
import { BreakBlockForm, type BreakBlockFormValues } from "../components/break-block-form.js";
import { EmbedConfigurator } from "../components/embed-configurator.js";
import { EventTypeDepositFields } from "../components/event-type-deposit-fields.js";
import { KioskCalendar, type KioskEvent } from "../components/kiosk-calendar.js";
import { KioskSettingsPanel, type KioskSettingsValues } from "../components/kiosk-settings-panel.js";
import { OverrideManager } from "../components/override-manager.js";
import { RecurringBookingPicker } from "../components/recurring-booking-picker.js";
import { RoutingForm } from "../components/routing-form.js";
import { TeamAssignmentEditor } from "../components/team-assignment-editor.js";
import { WebhookManager } from "../components/webhook-manager.js";
import { WorkflowBuilder, type WorkflowFormValues } from "../components/workflow-builder.js";
import { useAvailability } from "../hooks/use-availability.js";
import { scheduleToRRules, type WeeklySchedule } from "../utils/availability-rules.js";

afterEach(() => vi.unstubAllGlobals());

const PROVIDER = "3f0e8a52-6c1d-4f0b-9a37-0d5b1c2e4f60";
// Past slots are left out, so the clock has to stand before the dates used here
const NOW = new Date("2026-03-01T00:00:00Z");
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

describe("WorkflowBuilder → validateWorkflow / matchWorkflows", () => {
  function save(initialValues: React.ComponentProps<typeof WorkflowBuilder>["initialValues"]) {
    const onSave = vi.fn();
    render(<WorkflowBuilder initialValues={initialValues} onSave={onSave} />);
    fireEvent.click(screen.getByText("Save Workflow"));
    expect(onSave).toHaveBeenCalledTimes(1);
    return onSave.mock.calls[0][0] as WorkflowFormValues;
  }
  const asDefinition = (v: WorkflowFormValues) => ({ id: "w", ...v }) as unknown as WorkflowDefinition;

  it.each([
    [{ type: "send_email", to: "customer", subject: "Hi", body: "Hello" }],
    [{ type: "send_sms", to: "customer", body: "Hello" }],
    [{ type: "fire_webhook", url: "https://hooks.example.com/a", method: "PUT", headers: { "x-a": "1" } }],
    [{ type: "update_status", status: "confirmed" }],
  ])("saves %j as the server stores it", (action) => {
    const saved = save({ name: "W", trigger: "booking_created", actions: [action] });
    expect(saved.actions).toEqual([action]);
    expect(() => validateWorkflow(asDefinition(saved))).not.toThrow();
  });

  it("saves an action typed into the form", () => {
    const onSave = vi.fn();
    render(<WorkflowBuilder onSave={onSave} />);
    type(screen.getByLabelText("Workflow Name"), "SMS");
    const select = [...document.querySelectorAll("select")].find((s) =>
      [...s.options].some((o) => o.value === "fire_webhook"),
    )!;
    type(select, "fire_webhook");
    type(screen.getByLabelText(/URL/), "https://hooks.example.com/a");
    fireEvent.click(screen.getByText("Save Workflow"));
    const saved = onSave.mock.calls[0][0] as WorkflowFormValues;
    expect(saved.actions).toEqual([{ type: "fire_webhook", url: "https://hooks.example.com/a" }]);
    expect(() => validateWorkflow(asDefinition(saved))).not.toThrow();
  });

  it("turns actions saved by 0.5.0 into ones the server accepts", () => {
    const saved = save({
      name: "W",
      trigger: "booking_created",
      actions: [{ type: "send_sms", config: { to: "customer", body: "Hello" } }],
    });
    expect(() => validateWorkflow(asDefinition(saved))).not.toThrow();
  });

  it("offers only triggers the server knows", () => {
    const onSave = vi.fn();
    render(
      <WorkflowBuilder
        initialValues={{ name: "W", actions: [{ type: "update_status", status: "confirmed" }] }}
        onSave={onSave}
      />,
    );
    const values = [...(screen.getByLabelText("Trigger") as HTMLSelectElement).options].map((o) => o.value);
    expect(values.filter(Boolean).length).toBeGreaterThan(3);
    for (const trigger of values.filter(Boolean)) {
      expect(() =>
        validateWorkflow({ id: "w", name: "W", trigger, conditions: [], isActive: true,
          actions: [{ type: "update_status", status: "confirmed" }] } as unknown as WorkflowDefinition),
      ).not.toThrow();
    }
  });

  it("matches a list condition", () => {
    const saved = save({
      name: "W",
      trigger: "booking_created",
      conditions: [{ field: "status", operator: "in", value: "pending, confirmed" }],
      actions: [{ type: "update_status", status: "confirmed" }],
    });
    const w = asDefinition(saved);
    expect(() => validateWorkflow(w)).not.toThrow();
    expect(matchWorkflows([w], "booking_created", { status: "confirmed" })).toHaveLength(1);
    expect(matchWorkflows([w], "booking_created", { status: "cancelled" })).toHaveLength(0);
  });
});

describe("useAvailability → validateSlotQueryParams → getAvailableSlots", () => {
  async function request(timezone: string, date: Date) {
    const fetchMock = vi.fn(async (_url: string) => ({ ok: true, json: async () => ({ slots: [] }) }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useAvailability({ providerId: PROVIDER, date, timezone }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    return Object.fromEntries(new URL(fetchMock.mock.calls[0][0], "http://x").searchParams);
  }

  it.each(["UTC", "America/New_York", "Asia/Tokyo", "Pacific/Auckland"])(
    "asks for the customer's whole day in %s",
    async (timezone) => {
      const q = await request(timezone, new Date(2026, 2, 11));
      expect(validateSlotQueryParams(q)).toEqual(expect.objectContaining({ valid: true }));

      const rules: AvailabilityRuleInput[] = [
        {
          rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU",
          startTime: "00:00",
          endTime: "23:59",
          timezone,
        },
      ];
      const slots = getAvailableSlots(
        rules, [], [], { start: new Date(q.start), end: new Date(q.end) }, timezone, { duration: 60, now: NOW },
      );
      expect(slots).toHaveLength(23);
      expect(new Set(slots.map((s) => s.localStart.slice(0, 10)))).toEqual(new Set(["2026-03-11"]));
    },
  );
});

describe("scheduleToRRules → getAvailableSlots", () => {
  it("yields rules that compute in the provider's timezone", () => {
    const schedule: WeeklySchedule = { wednesday: [{ startTime: "09:00", endTime: "11:00" }] };
    const slots = getAvailableSlots(
      scheduleToRRules(schedule, "America/New_York"), [], [],
      { start: new Date("2026-03-09T00:00:00Z"), end: new Date("2026-03-15T23:59:59.999Z") },
      "America/New_York",
      { duration: 60, now: NOW },
    );
    expect(slots.map((s) => s.localStart.slice(0, 16))).toEqual(["2026-03-11T09:00", "2026-03-11T10:00"]);
  });
});

describe("OverrideManager → getAvailableSlots", () => {
  const rules: AvailabilityRuleInput[] = [
    { rrule: "FREQ=WEEKLY;BYDAY=WE", startTime: "09:00", endTime: "11:00", timezone: "America/New_York" },
  ];
  const slots = (o: AvailabilityOverrideInput) =>
    getAvailableSlots(
      rules, [o], [],
      { start: new Date("2026-03-11T00:00:00Z"), end: new Date("2026-03-11T23:59:59.999Z") },
      "America/New_York", { duration: 60, now: NOW },
    ).map((s) => s.localStart.slice(11, 16));

  it("blocks the picked day, or replaces its hours", () => {
    const onAdd = vi.fn();
    render(<OverrideManager overrides={[]} onAdd={onAdd} onRemove={() => {}} />);
    type(screen.getByLabelText("Date"), "2026-03-11");
    fireEvent.click(screen.getByText("Add Override"));
    expect(slots(onAdd.mock.calls[0][0])).toEqual([]);

    fireEvent.click(screen.getByLabelText("Custom Hours"));
    type(screen.getByLabelText("Date"), "2026-03-11");
    type(screen.getByLabelText("Override start time"), "14:00");
    type(screen.getByLabelText("Override end time"), "15:00");
    fireEvent.click(screen.getByText("Add Override"));
    expect(slots(onAdd.mock.calls[1][0])).toEqual(["14:00"]);
  });
});

describe("Kiosk settings → resolveKioskSettings → KioskCalendar", () => {
  const event: KioskEvent = {
    id: "e1",
    title: "Booking",
    customerName: "Jane",
    customerEmail: "jane@example.com",
    serviceName: "Cut",
    startsAt: new Date(2026, 2, 12, 10),
    endsAt: new Date(2026, 2, 12, 11),
    status: "confirmed",
    source: "online",
  };
  const calendar = (s: ReturnType<typeof resolveKioskSettings>) => (
    <KioskCalendar
      date={new Date(2026, 2, 11)}
      events={[event]}
      defaultView={s.defaultView}
      showFields={s.compactFields}
      blockDensity={s.blockDensity}
      colorMode={s.colorCoding}
      dayStartHour={s.dayStartHour}
      dayEndHour={s.dayEndHour}
    />
  );

  it("shows what was picked in the panel, for every view it offers", async () => {
    let saved!: KioskSettingsValues;
    const onSave = vi.fn(async (s: KioskSettingsValues) => void (saved = s));
    const panel = render(
      <KioskSettingsPanel isOpen settings={resolveKioskSettings()} onSave={onSave} onClose={() => {}} />,
    );
    const views = within(screen.getByRole("radiogroup", { name: "Default View" })).getAllByRole("radio");
    expect(views).toHaveLength(3);
    // Core's defaults are shown as they are
    expect(screen.getByLabelText("Customer Name")).toBeChecked();
    expect(screen.getByLabelText("Customer Email")).not.toBeChecked();

    fireEvent.click(views[1]);
    fireEvent.click(screen.getByLabelText("Customer Email"));
    type(screen.getByLabelText("Block Density"), "detailed");
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    panel.unmount();

    const resolved = resolveKioskSettings(saved);
    expect(resolved.defaultView).toBe("3day");
    expect(resolved.compactFields.customerEmail).toBe(true);
    const { container } = render(calendar(resolved));
    expect(container.querySelectorAll(".rbc-day-slot")).toHaveLength(3);
    expect(screen.getByText("Jane — Cut — jane@example.com")).toBeInTheDocument();
  });

  it.each([["day", 1], ["3day", 3], ["week", 7]] as const)("renders %s as %i days", (defaultView, days) => {
    const { container } = render(calendar(resolveKioskSettings({ defaultView })));
    expect(container.querySelectorAll(".rbc-day-slot")).toHaveLength(days);
  });

  it("moves the 3-day view by three days", () => {
    const onDateChange = vi.fn();
    render(
      <KioskCalendar date={new Date(2026, 2, 11)} events={[]} defaultView="3day" onDateChange={onDateChange} />,
    );
    expect(screen.getByText("Mar 11 – Mar 13, 2026")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    expect(onDateChange.mock.calls[0][0].getDate()).toBe(14);
  });

  it("limits a block by density", () => {
    const fields = { customerEmail: true, bookingStatus: true };
    const { rerender } = render(
      calendar(resolveKioskSettings({ defaultView: "week", blockDensity: "compact", compactFields: fields })),
    );
    expect(screen.getByText("Jane — Cut")).toBeInTheDocument();
    rerender(calendar(resolveKioskSettings({ defaultView: "week", blockDensity: "standard", compactFields: fields })));
    expect(screen.getByText("Jane — Cut — Confirmed")).toBeInTheDocument();
  });
});

describe("WebhookManager → validateWebhookSubscription", () => {
  it("offers exactly the server's triggers and emits a valid subscription", async () => {
    const onCreate = vi.fn();
    render(<WebhookManager webhooks={[]} onCreate={onCreate} />);
    fireEvent.click(screen.getAllByRole("button")[0]);
    type(screen.getByLabelText(/URL/), "https://hooks.example.com/tbk");
    const boxes = within(screen.getByRole("group", { name: "Triggers" })).getAllByRole("checkbox");
    boxes.forEach((b) => (b as HTMLInputElement).checked || fireEvent.click(b));
    fireEvent.submit(screen.getByLabelText(/URL/).closest("form") ?? document.body);
    if (!onCreate.mock.calls.length) {
      fireEvent.click(screen.getAllByRole("button").find((b) => /create|save|add/i.test(b.textContent!))!);
    }
    await waitFor(() => expect(onCreate).toHaveBeenCalled());
    const data = onCreate.mock.calls[0][0];
    expect([...data.triggers].sort()).toEqual([...WEBHOOK_TRIGGERS].sort());
    expect(() =>
      validateWebhookSubscription({ ...data, triggers: data.triggers as WebhookTrigger[], isActive: true }),
    ).not.toThrow();
  });
});

describe("EventTypeDepositFields → computeDepositAmount", () => {
  it("emits amounts the deposit is computed from", () => {
    const onCents = vi.fn();
    const onPct = vi.fn();
    render(
      <EventTypeDepositFields
        depositCents={null}
        depositPercentage={null}
        priceCents={9999}
        currency="USD"
        onDepositCentsChange={onCents}
        onDepositPercentageChange={onPct}
      />,
    );
    type(screen.getByLabelText("Fixed deposit"), "25.50");
    expect(computeDepositAmount({ depositCents: onCents.mock.lastCall![0] }, 9999)).toBe(2550);
    type(screen.getByLabelText("Percentage of price"), "50");
    expect(computeDepositAmount({ depositPercentage: onPct.mock.lastCall![0] }, 9999)).toBe(5000);
  });
});

describe("Forms → core validators", () => {
  it("BookingQuestions → validateQuestionResponses", async () => {
    const questions: BookingQuestion[] = [
      { key: "note", label: "Note", type: "short_text", isRequired: true },
      { key: "size", label: "Size", type: "single_select", isRequired: true, options: ["S", "M"] },
    ];
    const onSubmit = vi.fn();
    render(<BookingQuestions questions={questions} onSubmit={onSubmit} submitLabel="Book" />);
    type(screen.getByLabelText(/Name/), "Jane");
    type(screen.getByLabelText(/Email/), "jane@example.com");
    type(screen.getByLabelText(/Note/), "Hi");
    type(screen.getByLabelText(/Size/), "M");
    fireEvent.click(screen.getByText("Book"));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(validateQuestionResponses(questions, onSubmit.mock.calls[0][0].responses)).toEqual([]);
  });

  it("RecurringBookingPicker → generateOccurrences", () => {
    const onConfigChange = vi.fn();
    render(<RecurringBookingPicker onConfigChange={onConfigChange} onConfirm={() => {}} />);
    const select = screen.getByLabelText(/Frequency|Repeat/i) as HTMLSelectElement;
    for (const { value } of [...select.options]) {
      type(select, value);
      expect(
        generateOccurrences({
          startsAt: new Date("2026-03-11T10:00:00Z"),
          durationMinutes: 30,
          frequency: value as RecurringFrequency,
          count: 3,
        }),
      ).toHaveLength(3);
    }
  });

  it("RoutingForm → evaluateRoutingRules", async () => {
    const form: RoutingFormDefinition = {
      id: "f",
      title: "Route",
      fields: [{ key: "topic", label: "Topic", type: "dropdown", options: ["Sales", "Help"], required: true }],
      rules: [
        {
          id: "r",
          priority: 1,
          conditions: [{ fieldKey: "topic", operator: "equals", value: "Help" }],
          logic: "AND",
          eventTypeId: "help",
        } as unknown as RoutingFormDefinition["rules"][number],
      ],
      fallback: { eventTypeId: "sales" },
    };
    const onSubmit = vi.fn();
    render(<RoutingForm title={form.title} fields={form.fields} onSubmit={onSubmit} />);
    type(screen.getByLabelText(/Topic/), "Help");
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(evaluateRoutingRules(form, onSubmit.mock.calls[0][0])).toMatchObject({ matched: true });
  });

  it("BreakBlockForm → validateBreakBlock", async () => {
    let v!: BreakBlockFormValues;
    render(
      <BreakBlockForm
        defaultValues={{ title: "Lunch", date: "2026-03-11", startTime: "12:00", endTime: "13:00" }}
        onSubmit={async (values) => void (v = values)}
      />,
    );
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(v).toBeDefined());
    const block = {
      ...v,
      startTime: new Date(`${v.date}T${v.startTime}`),
      endTime: new Date(`${v.date}T${v.endTime}`),
    };
    expect(validateBreakBlock(block, []).valid).toBe(true);
  });

  it("TeamAssignmentEditor → getTeamSlots", () => {
    const onStrategyChange = vi.fn();
    render(
      <TeamAssignmentEditor members={[]} strategy="round_robin" onStrategyChange={onStrategyChange} onMemberUpdate={() => {}} />,
    );
    within(screen.getByRole("group", { name: "Assignment Strategy" }))
      .getAllByRole("button")
      .forEach((b) => fireEvent.click(b));
    const member = (userId: string, startTime: string, endTime: string): TeamMemberInput => ({
      userId, role: "member", priority: 0, weight: 100, overrides: [], bookings: [],
      rules: [{ rrule: "FREQ=WEEKLY;BYDAY=WE", startTime, endTime, timezone: "UTC" }],
    });
    // Free at 9 and 10, and at 10 and 11: one shared hour, three in all
    const count = (strategy: AssignmentStrategy) =>
      getTeamSlots(
        [member("a", "09:00", "11:00"), member("b", "10:00", "12:00")], strategy,
        { start: new Date("2026-03-11T00:00:00Z"), end: new Date("2026-03-11T23:59:59.999Z") },
        "UTC", { duration: 60, now: NOW },
      ).length;
    const emitted = onStrategyChange.mock.calls.map(([s]) => s as AssignmentStrategy);
    expect(Object.fromEntries(emitted.map((s) => [s, count(s)]))).toMatchObject({ round_robin: 3, collective: 1 });
  });
});

describe("EmbedConfigurator ↔ generateEmbedSnippet", () => {
  const src = (snippet: string) => /src="([^"]+)"/.exec(snippet)![1];
  const shown = (c: HTMLElement) => src(c.querySelector(".tbk-embed-snippet code")!.textContent!);
  const props = {
    eventTypes: [{ slug: "cut", title: "Cut" }],
    providerId: "p1",
    baseUrl: "https://book.example.com/",
  } as unknown as React.ComponentProps<typeof EmbedConfigurator>;

  it("loads the same script, or the one given", () => {
    const { container, rerender } = render(<EmbedConfigurator {...props} />);
    expect(shown(container)).toBe(
      src(generateEmbedSnippet({ baseUrl: props.baseUrl, providerId: "p1", eventTypeSlug: "cut", mode: "inline" })),
    );
    rerender(<EmbedConfigurator {...props} scriptUrl="https://cdn.example.com/e.js" />);
    expect(shown(container)).toBe("https://cdn.example.com/e.js");
  });
});
