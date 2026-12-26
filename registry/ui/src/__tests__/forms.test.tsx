import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { BookingQuestions } from "../components/booking-questions.js";
import { BreakBlockForm } from "../components/break-block-form.js";
import { ManualBookingForm } from "../components/manual-booking-form.js";
import { ProviderAuth } from "../components/provider-auth.js";
import { RoutingForm } from "../components/routing-form.js";
import { WalkInEntryForm } from "../components/walk-in-entry-form.js";

const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

afterEach(() => vi.unstubAllGlobals());

describe("BookingQuestions", () => {
  const fillContact = () => {
    fireEvent.change(document.getElementById("tbk-name")!, { target: { value: " Jane " } });
    fireEvent.change(document.getElementById("tbk-email")!, { target: { value: "jane@example.com" } });
  };
  const submit = () => fireEvent.click(screen.getByRole("button", { name: "Continue" }));

  it("keeps answers whose question key clashes with a built-in field", async () => {
    const onSubmit = vi.fn();
    render(
      <BookingQuestions
        questions={[{ key: "name", label: "Pet", type: "short_text", isRequired: true }]}
        onSubmit={onSubmit}
      />,
    );
    fillContact();
    type(/Pet/, "Rex");
    submit();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ name: "Jane", responses: { name: "Rex" } });
  });

  it("supports keys with dots and shows their validation errors", async () => {
    const onSubmit = vi.fn();
    render(
      <BookingQuestions
        questions={[{ key: "pet.name", label: "Pet", type: "short_text", isRequired: true }]}
        onSubmit={onSubmit}
      />,
    );
    fillContact();
    submit();
    expect(await screen.findByText("Pet is required")).toBeInTheDocument();
    type(/Pet/, "Rex");
    submit();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].responses).toEqual({ "pet.name": "Rex" });
  });

  it("offers the options of a multi_select question", async () => {
    const onSubmit = vi.fn();
    render(
      <BookingQuestions
        questions={[
          { key: "extras", label: "Extras", type: "multi_select", options: ["Wash", "Dry", "Trim"], isRequired: true },
        ]}
        onSubmit={onSubmit}
      />,
    );
    fillContact();
    submit();
    expect(await screen.findByText("Extras is required")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Wash" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Trim" }));
    submit();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].responses).toEqual({ extras: ["Wash", "Trim"] });
  });

  it("returns strings for checkbox questions, as typed", async () => {
    const onSubmit = vi.fn();
    render(
      <BookingQuestions
        questions={[
          { key: "terms", label: "Terms", type: "checkbox", isRequired: true },
          { key: "news", label: "News", type: "checkbox", isRequired: false },
        ]}
        onSubmit={onSubmit}
      />,
    );
    fillContact();
    fireEvent.click(screen.getByLabelText(/Terms/));
    submit();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].responses).toEqual({ terms: "Yes", news: "" });
  });

  it("rejects a name made of spaces", async () => {
    const onSubmit = vi.fn();
    render(<BookingQuestions onSubmit={onSubmit} />);
    type(/Name/, "   ");
    type(/Email/, "jane@example.com");
    submit();
    expect(await screen.findByText("Name is required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("blocks a second submit while an async onSubmit is pending and shows its error", async () => {
    let fail!: (e: Error) => void;
    const onSubmit = vi.fn(() => new Promise<void>((_, rej) => (fail = rej)));
    render(<BookingQuestions onSubmit={onSubmit} />);
    fillContact();
    submit();
    const busy = await screen.findByRole("button", { name: "Submitting..." });
    expect(busy).toBeDisabled();
    await act(async () => fail(new Error("Network down")));
    expect(screen.getByText("Network down")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).not.toBeDisabled();
  });
});

describe("RoutingForm", () => {
  it("enforces a required checkbox group and always returns arrays", async () => {
    const onSubmit = vi.fn();
    render(
      <RoutingForm
        title="Find"
        fields={[
          { key: "needs", label: "Needs", type: "checkbox", options: ["A", "B"], required: true },
          { key: "single.one", label: "Single", type: "checkbox", options: ["Only"] },
          { key: "none", label: "None", type: "checkbox", options: ["X", "Y"] },
        ]}
        onSubmit={onSubmit}
      />,
    );
    fireEvent.click(screen.getByText("Continue"));
    expect(await screen.findByText("Needs is required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText("A"));
    fireEvent.click(screen.getByLabelText("Only"));
    fireEvent.click(screen.getByText("Continue"));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith({ needs: ["A"], "single.one": ["Only"] });
  });

  it("omits an unticked single checkbox", async () => {
    const onSubmit = vi.fn();
    render(
      <RoutingForm
        title="Find"
        fields={[{ key: "one", label: "One", type: "checkbox", options: ["Only"] }]}
        onSubmit={onSubmit}
      />,
    );
    fireEvent.click(screen.getByText("Continue"));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({}));
  });

  it("names its option groups", () => {
    render(
      <RoutingForm
        title="Find"
        fields={[{ key: "r", label: "Visit type", type: "radio", options: ["New", "Return"] }]}
        onSubmit={() => {}}
      />,
    );
    expect(screen.getByRole("radiogroup", { name: "Visit type" })).toBeInTheDocument();
  });
});

describe("ManualBookingForm", () => {
  const services = [
    { id: "cut", title: "Cut", durationMinutes: 30 },
    { id: "dye", title: "Dye", durationMinutes: 90 },
  ];
  const fill = () => {
    type(/Date/, "2026-03-10");
    type(/Start Time/, "09:00");
    type(/Full Name/, "Jane");
    type(/Email/, "jane@example.com");
  };

  it("submits once and shows a failure", async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error("Slot taken"));
    render(<ManualBookingForm eventTypes={services} onSubmit={onSubmit} />);
    fill();
    fireEvent.click(screen.getByText("Create Booking"));
    expect(await screen.findByText("Slot taken")).toBeInTheDocument();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ eventTypeId: "cut", date: "2026-03-10" });
  });

  it("selects a service when services load after mount", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(<ManualBookingForm eventTypes={[]} onSubmit={onSubmit} />);
    rerender(<ManualBookingForm eventTypes={services} onSubmit={onSubmit} />);
    fill();
    fireEvent.click(screen.getByText("Create Booking"));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].eventTypeId).toBe("cut");
  });

  it("follows a newly clicked slot without wiping typed details", async () => {
    const { rerender } = render(
      <ManualBookingForm
        eventTypes={services}
        onSubmit={async () => {}}
        defaultValues={{ date: "2026-03-10", startTime: "09:00" }}
      />,
    );
    type(/Full Name/, "Jane");
    rerender(
      <ManualBookingForm
        eventTypes={services}
        onSubmit={async () => {}}
        defaultValues={{ date: "2026-03-10", startTime: "14:30" }}
      />,
    );
    expect(screen.getByLabelText(/Start Time/)).toHaveValue("14:30");
    expect(screen.getByLabelText(/Full Name/)).toHaveValue("Jane");
  });
});

describe("BreakBlockForm", () => {
  it("rejects an end before the start", async () => {
    const onSubmit = vi.fn();
    render(
      <BreakBlockForm
        onSubmit={onSubmit}
        defaultValues={{ title: "Lunch", date: "2026-03-10", startTime: "13:00", endTime: "12:00" }}
      />,
    );
    fireEvent.click(screen.getByText("Add Block"));
    expect(await screen.findByText(/End time must be after/)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("disables the quick action while a submit is running", async () => {
    let finish!: () => void;
    const onSubmit = vi.fn(() => new Promise<void>((r) => (finish = r)));
    render(<BreakBlockForm onSubmit={onSubmit} />);
    const quick = screen.getByText("Block rest of day");
    fireEvent.click(quick);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(quick).toBeDisabled();
    await act(async () => finish());
    expect(quick).not.toBeDisabled();
  });

  it("follows changed default values", () => {
    const p = { onSubmit: async () => {} };
    const { rerender } = render(<BreakBlockForm {...p} defaultValues={{ startTime: "12:00" }} />);
    rerender(<BreakBlockForm {...p} defaultValues={{ startTime: "15:00" }} />);
    expect(screen.getByLabelText(/Start/)).toHaveValue("15:00");
  });
});

describe("WalkInEntryForm", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });
  const services = [{ id: "cut", title: "Cut", durationMinutes: 30, priceCents: 3000, currency: "JPY" }];
  const providers = [{ id: "p1", displayName: "Al", acceptingWalkIns: true }];
  const result = { queuePosition: 2, estimatedWaitMinutes: 15 };

  it("adds a walk-in and shows the position", async () => {
    const onSubmit = vi.fn().mockResolvedValue(result);
    render(<WalkInEntryForm eventTypes={services} providers={providers} onSubmit={onSubmit} />);
    expect(screen.getByText(/¥3,000/)).toBeInTheDocument();
    type(/Customer Name/, "James");
    fireEvent.click(screen.getByText("Add to Queue"));
    expect(await screen.findByText("#2")).toBeInTheDocument();
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ eventTypeId: "cut", providerId: "p1" });
  });

  it("works when services and the only provider load after mount", async () => {
    const onSubmit = vi.fn().mockResolvedValue(result);
    const { rerender } = render(<WalkInEntryForm eventTypes={[]} providers={[]} onSubmit={onSubmit} />);
    rerender(<WalkInEntryForm eventTypes={services} providers={providers} onSubmit={onSubmit} />);
    type(/Customer Name/, "James");
    fireEvent.click(screen.getByText("Add to Queue"));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ eventTypeId: "cut", providerId: "p1" });
  });

  it("does not notify again on every parent render", () => {
    const calls = vi.fn();
    const ui = () => (
      <WalkInEntryForm
        eventTypes={services.map((s) => ({ ...s }))}
        providers={providers}
        onSubmit={async () => result}
        onServiceChange={(id, d) => calls(id, d)}
      />
    );
    const { rerender } = render(ui());
    rerender(ui());
    rerender(ui());
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it("survives corrupt recent-customer storage", () => {
    localStorage.setItem("tbk-recent-walkins", '"not an array"');
    expect(() =>
      render(<WalkInEntryForm eventTypes={services} providers={providers} onSubmit={async () => result} />),
    ).not.toThrow();
  });
});

describe("ProviderAuth", () => {
  const login = () => {
    type("Email", "a@b.co");
    type("Password", "hunter22");
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));
  };

  it("logs in", async () => {
    const user = { id: "1", displayName: "Al" };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(user))));
    const onLoginSuccess = vi.fn();
    render(<ProviderAuth onLoginSuccess={onLoginSuccess} />);
    login();
    await waitFor(() => expect(onLoginSuccess).toHaveBeenCalledWith(user));
  });

  it("shows a readable message when the server returns HTML", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>oops", { status: 500 })));
    render(<ProviderAuth />);
    login();
    expect(await screen.findByRole("alert")).toHaveTextContent("Login failed.");
  });

  it("does not claim a reset email was sent when the server failed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 503 })));
    render(<ProviderAuth />);
    fireEvent.click(screen.getByText("Forgot password?"));
    type("Email", "a@b.co");
    fireEvent.click(screen.getByText("Send Reset Link"));
    expect(await screen.findByText(/Failed to send reset email/)).toBeInTheDocument();
  });

  it("does not reveal unknown accounts on reset", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 404 })));
    render(<ProviderAuth />);
    fireEvent.click(screen.getByText("Forgot password?"));
    type("Email", "a@b.co");
    fireEvent.click(screen.getByText("Send Reset Link"));
    expect(await screen.findByText("Check your email")).toBeInTheDocument();
  });

  it("never puts credentials in the URL if submitted before hydration", () => {
    const { container } = render(<ProviderAuth />);
    expect(container.querySelector("form")!.getAttribute("method")).toBe("post");
  });
});
