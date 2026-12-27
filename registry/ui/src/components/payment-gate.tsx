"use client";

import React, { useRef, useState, useCallback } from "react";
import { cn } from "../utils/cn.js";
import { formatAmount } from "../utils/currency.js";

/** What kind of payment is being collected. Drives copy and labels. */
export type PaymentGateMode = "prepayment" | "deposit" | "no_show_hold";

/** Props for the PaymentGate component */
export interface PaymentGateProps {
  /** Amount in smallest currency unit (e.g., cents) */
  amountCents: number;
  /** ISO 4217 currency code (e.g., "USD") */
  currency: string;
  /** Stripe client secret for the PaymentIntent */
  clientSecret: string;
  /**
   * Type of payment being collected. Affects header copy and the submit label.
   * Defaults to "prepayment" for backwards compatibility.
   */
  mode?: PaymentGateMode;
  /**
   * Total event price in cents. When `mode === "deposit"`, used to display
   * the remaining balance ("Balance of $X due at the appointment").
   */
  totalPriceCents?: number;
  /**
   * Confirms the payment with your provider when the customer presses the pay
   * button (e.g. calls `stripe.confirmPayment()`). Resolve with the
   * PaymentIntent (or SetupIntent) ID once the money is secured; throw to show
   * the error and let the customer retry. Anything but an ID counts as a failure.
   */
  onConfirmPayment: () => Promise<string>;
  /**
   * Called with that ID after `onConfirmPayment` succeeded. If it fails, the
   * error is shown and pressing the button again only repeats this call: the
   * card is not charged twice.
   */
  onPaymentSuccess: (paymentIntentId: string) => void | Promise<void>;
  /** Called when payment fails */
  onPaymentError?: (error: string) => void;
  /** Called when the user cancels/goes back */
  onCancel?: () => void;
  /** Whether the payment is currently processing */
  isProcessing?: boolean;
  /** Label for the pay button (default: "Pay {amount}") */
  submitLabel?: string;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
  /**
   * Render prop for the payment form element.
   * Integrators mount their Stripe Elements (or other payment UI) here.
   * If not provided, a placeholder is rendered.
   */
  renderPaymentElement?: () => React.ReactNode;
}

const MODE_COPY: Record<PaymentGateMode, { title: string; verb: string }> = {
  prepayment: { title: "Payment", verb: "Pay" },
  deposit: { title: "Pay deposit", verb: "Pay deposit of" },
  no_show_hold: { title: "Authorize card", verb: "Authorize" },
};

/**
 * Payment gate component that wraps a Stripe Payment Element (or similar).
 *
 * This component provides the UI shell for collecting payment during booking.
 * The actual Stripe Elements integration is injected via `renderPaymentElement`
 * since it requires `@stripe/react-stripe-js` which is an app-level dependency.
 *
 * Supports: Card, Apple Pay, Google Pay (via Stripe Payment Element).
 *
 * @example
 * ```tsx
 * <PaymentGate
 *   amountCents={2500}
 *   currency="USD"
 *   clientSecret={clientSecret}
 *   onConfirmPayment={async () => {
 *     const { error, paymentIntent } = await stripe.confirmPayment({
 *       elements,
 *       redirect: "if_required",
 *     });
 *     if (error) throw new Error(error.message);
 *     // "requires_capture" is an authorized deposit or no-show hold
 *     if (!["succeeded", "requires_capture"].includes(paymentIntent.status)) {
 *       throw new Error("The payment is not complete yet.");
 *     }
 *     return paymentIntent.id;
 *   }}
 *   onPaymentSuccess={(id) => confirmBooking(id)}
 *   renderPaymentElement={() => <PaymentElement />}
 * />
 * ```
 */
export function PaymentGate({
  amountCents,
  currency,
  clientSecret,
  mode = "prepayment",
  totalPriceCents,
  onConfirmPayment,
  onPaymentSuccess,
  onPaymentError,
  onCancel,
  isProcessing: externalProcessing,
  submitLabel,
  className,
  style,
  renderPaymentElement,
}: PaymentGateProps) {
  const [internalProcessing, setInternalProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  /** Client secret whose payment is confirmed and handled by the parent */
  const [doneSecret, setDoneSecret] = useState<string | null>(null);
  /** Last confirmed payment: a retry after it must not charge the card again */
  const confirmed = useRef<{ secret: string; paymentId: string } | null>(null);
  const inFlight = useRef(false);
  const processing = externalProcessing || internalProcessing;
  const isDone = doneSecret === clientSecret;

  const formattedAmount = formatAmount(amountCents, currency);
  const copy = MODE_COPY[mode];
  const buttonLabel = submitLabel ?? `${copy.verb} ${formattedAmount}`;
  const remainingCents =
    mode === "deposit" && typeof totalPriceCents === "number"
      ? Math.max(0, totalPriceCents - amountCents)
      : 0;

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (processing || isDone || inFlight.current) return;

      inFlight.current = true;
      setInternalProcessing(true);
      setErrorMessage(null);

      const isConfirmed = () => confirmed.current?.secret === clientSecret;
      try {
        let payment = isConfirmed() ? confirmed.current : null;
        if (!payment) {
          const paymentId = await onConfirmPayment();
          if (typeof paymentId !== "string" || !paymentId) {
            throw new Error("The payment could not be confirmed.");
          }
          payment = confirmed.current = { secret: clientSecret, paymentId };
        }
        await onPaymentSuccess(payment.paymentId);
        setDoneSecret(clientSecret);
      } catch (err) {
        const message =
          err instanceof Error && err.message ? err.message : "Payment failed";
        setErrorMessage(message);
        // With the money taken, what failed is the parent's own follow-up
        if (!isConfirmed()) onPaymentError?.(message);
      } finally {
        inFlight.current = false;
        setInternalProcessing(false);
      }
    },
    [processing, isDone, clientSecret, onConfirmPayment, onPaymentSuccess, onPaymentError],
  );

  return (
    <div
      className={cn("tbk-payment-gate", className)}
      style={style}
    >
      <div className="tbk-payment-header">
        <h3 className="tbk-payment-title">{copy.title}</h3>
        <p className="tbk-payment-amount">{formattedAmount}</p>
        {mode === "deposit" && remainingCents > 0 && (
          <p className="tbk-payment-balance-note">
            Balance of {formatAmount(remainingCents, currency)} due at the appointment.
          </p>
        )}
      </div>

      <form onSubmit={handleSubmit} className="tbk-payment-form">
        <div className="tbk-payment-element">
          {renderPaymentElement ? (
            renderPaymentElement()
          ) : (
            <div className="tbk-payment-placeholder">
              <p>Payment element will be mounted here.</p>
              <p className="tbk-payment-hint">
                Provide a <code>renderPaymentElement</code> prop to render
                your Stripe PaymentElement.
              </p>
            </div>
          )}
        </div>

        {errorMessage && (
          <div className="tbk-alert tbk-alert-error" role="alert">
            {errorMessage}
          </div>
        )}

        <div className="tbk-payment-actions">
          <button
            type="submit"
            className="tbk-button-primary"
            disabled={processing || isDone}
          >
            {processing ? "Processing..." : buttonLabel}
          </button>

          {onCancel && (
            <button
              type="button"
              className="tbk-button-secondary"
              onClick={onCancel}
              disabled={processing}
            >
              Cancel
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
