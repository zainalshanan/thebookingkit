import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { PaymentGate } from "../components/payment-gate.js";
import { PaymentHistory, type PaymentDisplayRecord } from "../components/payment-history.js";
import { EventTypeDepositFields } from "../components/event-type-deposit-fields.js";

const base: PaymentDisplayRecord = {
  id: "1",
  bookingId: "booking-1",
  customerName: "Jane",
  amountCents: 10000,
  currency: "USD",
  status: "succeeded",
  paymentType: "prepayment",
  refundAmountCents: 0,
  createdAt: new Date(2026, 2, 10, 12),
};

describe("PaymentGate", () => {
  const props = { amountCents: 2500, currency: "USD", clientSecret: "pi_123_secret_abc", onConfirmPayment: async () => "pi_123" };

  it.each([
    ["USD", 2500, "Pay $25.00"],
    ["JPY", 2500, "Pay ¥2,500"],
    ["krw", 50000, "Pay ₩50,000"],
    ["KWD", 2500, /Pay KWD\s2\.500/],
    // Stripe keeps these two-decimal even though they have no minor unit
    ["ISK", 50000, /Pay ISK\s500/],
  ])("formats %s amounts in the smallest currency unit", (currency, amountCents, label) => {
    render(
      <PaymentGate {...props} currency={currency} amountCents={amountCents} onPaymentSuccess={() => {}} />,
    );
    expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
  });

  it.each([undefined, null, "", {}])("never reports success when the confirmation yields %j", async (id) => {
    const onPaymentSuccess = vi.fn();
    const onPaymentError = vi.fn();
    render(
      <PaymentGate
        {...props}
        onConfirmPayment={async () => id as string}
        onPaymentSuccess={onPaymentSuccess}
        onPaymentError={onPaymentError}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pay $25.00" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be confirmed");
    expect(onPaymentSuccess).not.toHaveBeenCalled();
    expect(onPaymentError).toHaveBeenCalledTimes(1);
  });

  it("never reports success to an untyped caller without onConfirmPayment", async () => {
    const onPaymentSuccess = vi.fn();
    render(
      <PaymentGate {...props} onConfirmPayment={undefined as never} onPaymentSuccess={onPaymentSuccess} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pay $25.00" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(onPaymentSuccess).not.toHaveBeenCalled();
  });

  it("stays disabled until an async payment handler settles", async () => {
    let finish!: () => void;
    const onPaymentSuccess = vi.fn(() => new Promise<void>((r) => (finish = r)));
    render(<PaymentGate {...props} isProcessing={false} onPaymentSuccess={onPaymentSuccess} />);
    fireEvent.click(screen.getByRole("button", { name: "Pay $25.00" }));
    const busy = await screen.findByRole("button", { name: "Processing..." });
    expect(busy).toBeDisabled();
    fireEvent.submit(busy.closest("form")!);
    await waitFor(() => expect(onPaymentSuccess).toHaveBeenCalledTimes(1));
    await act(async () => finish());
    expect(onPaymentSuccess).toHaveBeenCalledTimes(1);
    // Paid: the button must not start a second payment
    expect(screen.getByRole("button", { name: "Pay $25.00" })).toBeDisabled();
  });

  it("reports an async failure to the parent and the customer", async () => {
    const onPaymentError = vi.fn();
    render(
      <PaymentGate
        {...props}
        onConfirmPayment={async () => {
          throw new Error("Your card was declined.");
        }}
        onPaymentSuccess={() => {}}
        onPaymentError={onPaymentError}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pay $25.00" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your card was declined.");
    expect(onPaymentError).toHaveBeenCalledWith("Your card was declined.");
  });

  it("only reports success after onConfirmPayment resolves", async () => {
    const onPaymentSuccess = vi.fn();
    const onConfirmPayment = vi
      .fn()
      .mockRejectedValueOnce(new Error("Declined"))
      .mockResolvedValueOnce("pi_confirmed");
    render(
      <PaymentGate {...props} onConfirmPayment={onConfirmPayment} onPaymentSuccess={onPaymentSuccess} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pay $25.00" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Declined");
    expect(onPaymentSuccess).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Pay $25.00" }));
    await waitFor(() => expect(onPaymentSuccess).toHaveBeenCalledWith("pi_confirmed"));
    expect(screen.queryByRole("alert")).toBeNull();
    // The card has been charged: a second click must not charge it again.
    expect(screen.getByRole("button", { name: "Pay $25.00" })).toBeDisabled();
  });

  it("retries saving the booking without charging again", async () => {
    const onConfirmPayment = vi.fn().mockResolvedValue("pi_9");
    const onPaymentSuccess = vi.fn().mockRejectedValueOnce(new Error("Booking not saved")).mockResolvedValue(undefined);
    const onPaymentError = vi.fn();
    render(
      <PaymentGate
        clientSecret="pi_9_secret_x"
        amountCents={1000}
        currency="USD"
        mode="prepayment"
        onConfirmPayment={onConfirmPayment}
        onPaymentSuccess={onPaymentSuccess}
        onPaymentError={onPaymentError}
      />,
    );
    const pay = screen.getByRole("button", { name: /pay/i });
    fireEvent.click(pay);
    expect(await screen.findByRole("alert")).toHaveTextContent("Booking not saved");
    // The money was taken: a parent that releases the slot here would lose the booking
    expect(onPaymentError).not.toHaveBeenCalled();
    fireEvent.click(pay);
    await waitFor(() => expect(onPaymentSuccess).toHaveBeenCalledTimes(2));
    expect(onPaymentSuccess).toHaveBeenLastCalledWith("pi_9");
    expect(onConfirmPayment).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText("Processing...")).toBeNull());
    expect(pay).toBeDisabled();
  });
});

describe("PaymentHistory", () => {
  const card = (label: string) => screen.getByText(label).nextElementSibling;

  it("nets a full refund to zero rather than a loss", () => {
    render(
      <PaymentHistory payments={[{ ...base, status: "refunded", refundAmountCents: 10000 }]} />,
    );
    // same definitions as computePaymentSummary in @thebookingkit/core
    expect(card("Total Revenue")).toHaveTextContent("$0.00");
    expect(card("Total Refunded")).toHaveTextContent("$100.00");
    expect(card("Net Revenue")).toHaveTextContent("$0.00");
  });

  it("does not count a fee kept back from a charge a second time", () => {
    render(
      <PaymentHistory
        payments={[
          { ...base, status: "partially_refunded", refundAmountCents: 8000, stripePaymentIntentId: "pi_1" },
          { ...base, id: "2", paymentType: "cancellation_fee", amountCents: 2000, stripePaymentIntentId: "pi_1" },
        ]}
      />,
    );
    expect(card("Net Revenue")).toHaveTextContent("$20.00");
  });

  it("never adds different currencies together", () => {
    render(
      <PaymentHistory
        payments={[base, { ...base, id: "2", currency: "JPY", amountCents: 3000 }]}
      />,
    );
    expect(card("Total Revenue")).toHaveTextContent("$100.00");
    expect(card("Total Revenue")).toHaveTextContent("¥3,000");
    expect(screen.getAllByText("¥3,000").length).toBeGreaterThan(0);
  });

  it("opens a payment from the keyboard without stealing the booking link", () => {
    const onPaymentClick = vi.fn();
    const onBookingClick = vi.fn();
    render(
      <PaymentHistory payments={[base]} onPaymentClick={onPaymentClick} onBookingClick={onBookingClick} />,
    );
    // rows keep their table semantics
    expect(screen.getAllByRole("row")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /3\/10\/2026/ }));
    expect(onPaymentClick).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /View/ }));
    expect(onBookingClick).toHaveBeenCalledWith("booking-1");
    expect(onPaymentClick).toHaveBeenCalledTimes(1);
  });

  it("does not submit a surrounding form", () => {
    render(<PaymentHistory payments={[base]} onBookingClick={() => {}} />);
    expect(screen.getByRole("button", { name: /View/ })).toHaveAttribute("type", "button");
  });
});

describe("EventTypeDepositFields", () => {
  function Harness({ currency = "USD", onCents = () => {} }: { currency?: string; onCents?: (v: number | null) => void }) {
    const [cents, setCents] = useState<number | null>(null);
    const [pct, setPct] = useState<number | null>(null);
    return (
      <EventTypeDepositFields
        depositCents={cents}
        depositPercentage={pct}
        priceCents={10000}
        currency={currency}
        onDepositCentsChange={(v) => {
          setCents(v);
          onCents(v);
        }}
        onDepositPercentageChange={setPct}
      />
    );
  }

  it("lets the user type a multi-digit amount", () => {
    const onCents = vi.fn();
    render(<Harness onCents={onCents} />);
    const input = screen.getByLabelText("Fixed deposit") as HTMLInputElement;
    // Append keystrokes to whatever the field currently shows, as a browser does.
    for (const key of ["2", "5", ".", "5"]) {
      fireEvent.change(input, { target: { value: input.value + key } });
    }
    expect(input.value).toBe("25.5");
    expect(onCents).toHaveBeenLastCalledWith(2550);
    expect(screen.getByText(/Customers will pay \$25\.50 upfront/)).toBeInTheDocument();
  });

  it("uses whole units for zero-decimal currencies", () => {
    const onCents = vi.fn();
    render(<Harness currency="JPY" onCents={onCents} />);
    fireEvent.change(screen.getByLabelText("Fixed deposit"), { target: { value: "2500" } });
    expect(onCents).toHaveBeenLastCalledWith(2500);
    expect(screen.getByText(/Customers will pay ¥2,500 upfront/)).toBeInTheDocument();
  });

  it("follows an outside change to the deposit", () => {
    const p = {
      depositPercentage: null,
      priceCents: 10000,
      currency: "USD",
      onDepositCentsChange: () => {},
      onDepositPercentageChange: () => {},
    };
    const { rerender } = render(<EventTypeDepositFields {...p} depositCents={1000} />);
    expect(screen.getByLabelText("Fixed deposit")).toHaveValue(10);
    rerender(<EventTypeDepositFields {...p} depositCents={2550} />);
    expect(screen.getByLabelText("Fixed deposit")).toHaveValue(25.5);
  });

  it("emits whole percentages, which is what the column stores", () => {
    const onPct = vi.fn();
    render(
      <EventTypeDepositFields
        depositCents={null}
        depositPercentage={null}
        priceCents={10000}
        currency="USD"
        onDepositCentsChange={() => {}}
        onDepositPercentageChange={onPct}
      />,
    );
    fireEvent.change(screen.getByLabelText("Percentage of price"), { target: { value: "12.5" } });
    expect(onPct).not.toHaveBeenCalledWith(12.5);
  });
});
