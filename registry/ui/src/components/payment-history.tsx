"use client";

import React, { useMemo, useState } from "react";
import { cn } from "../utils/cn.js";
import { formatAmount } from "../utils/currency.js";

/** A payment record for display */
export interface PaymentDisplayRecord {
  id: string;
  bookingId: string;
  customerName?: string;
  customerEmail?: string;
  amountCents: number;
  currency: string;
  status:
    | "pending"
    | "authorized"
    | "succeeded"
    | "failed"
    | "refunded"
    | "partially_refunded"
    | "released";
  paymentType: "prepayment" | "deposit" | "no_show_hold" | "cancellation_fee";
  refundAmountCents: number;
  /**
   * PaymentIntent of the charge. A cancellation fee that shares it with a
   * prepayment or deposit was kept back from that charge, so it is listed but
   * not added to the revenue a second time.
   */
  stripePaymentIntentId?: string | null;
  createdAt: Date;
}

/** Props for the PaymentHistory component */
export interface PaymentHistoryProps {
  /** Payment records to display */
  payments: PaymentDisplayRecord[];
  /** IANA timezone for dates and the date filter (default: the browser's) */
  timezone?: string;
  /** Called when a row is clicked */
  onPaymentClick?: (payment: PaymentDisplayRecord) => void;
  /** Called when the booking link is clicked */
  onBookingClick?: (bookingId: string) => void;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

/**
 * Payment history table for the provider dashboard.
 *
 * Displays payment records with filtering by status and date range,
 * and summary totals for revenue and refunds.
 *
 * @example
 * ```tsx
 * <PaymentHistory
 *   payments={payments}
 *   onBookingClick={(id) => router.push(`/bookings/${id}`)}
 * />
 * ```
 */
export function PaymentHistory({
  payments,
  timezone,
  onPaymentClick,
  onBookingClick,
  className,
  style,
}: PaymentHistoryProps) {
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const filteredPayments = useMemo(() => {
    let result = payments;

    if (statusFilter !== "all") {
      result = result.filter((p) => p.status === statusFilter);
    }

    if (typeFilter !== "all") {
      result = result.filter((p) => p.paymentType === typeFilter);
    }

    if (dateFrom) {
      result = result.filter((p) => toDateKey(p.createdAt, timezone) >= dateFrom);
    }

    if (dateTo) {
      result = result.filter((p) => toDateKey(p.createdAt, timezone) <= dateTo);
    }

    return result;
  }, [payments, statusFilter, typeFilter, dateFrom, dateTo, timezone]);

  // One set of totals per currency: amounts in different currencies (or with
  // different smallest units) cannot be added together.
  const totals = useMemo(() => {
    const byCurrency = new Map<string, CurrencyTotals>();
    const chargedIntents = new Set(
      payments
        .filter((p) => p.paymentType !== "cancellation_fee")
        .map((p) => p.stripePaymentIntentId),
    );

    for (const p of filteredPayments) {
      const currency = p.currency.toUpperCase();
      const t = byCurrency.get(currency) ?? {
        currency,
        revenue: 0,
        refunded: 0,
        net: 0,
        deposits: 0,
      };
      byCurrency.set(currency, t);

      const isRetainedFee =
        p.paymentType === "cancellation_fee" &&
        !!p.stripePaymentIntentId &&
        chargedIntents.has(p.stripePaymentIntentId);
      if (isRetainedFee) continue;

      if (p.status === "succeeded" || p.status === "partially_refunded") {
        t.revenue += p.amountCents;
        t.net += p.amountCents;
        if (p.paymentType === "deposit") t.deposits += p.amountCents;
      }
      // A full refund returns money that was collected first: it nets to zero.
      if (p.status === "refunded") t.net += p.amountCents;
      t.refunded += p.refundAmountCents;
      t.net -= p.refundAmountCents;
    }

    return byCurrency.size > 0
      ? [...byCurrency.values()]
      : [
          {
            currency: payments[0]?.currency ?? "USD",
            revenue: 0,
            refunded: 0,
            net: 0,
            deposits: 0,
          },
        ];
  }, [payments, filteredPayments]);

  const formatTotals = (key: "revenue" | "refunded" | "net" | "deposits") =>
    totals.map((t) => formatAmount(t[key], t.currency)).join(" + ");

  return (
    <div
      className={cn("tbk-payment-history", className)}
      style={style}
    >
      {/* Summary cards */}
      <div className="tbk-payment-summary">
        <div className="tbk-summary-card">
          <span className="tbk-summary-label">Total Revenue</span>
          <span className="tbk-summary-value">
            {formatTotals("revenue")}
          </span>
        </div>
        <div className="tbk-summary-card">
          <span className="tbk-summary-label">Total Refunded</span>
          <span className="tbk-summary-value">
            {formatTotals("refunded")}
          </span>
        </div>
        <div className="tbk-summary-card">
          <span className="tbk-summary-label">Net Revenue</span>
          <span className="tbk-summary-value">
            {formatTotals("net")}
          </span>
        </div>
        <div className="tbk-summary-card">
          <span className="tbk-summary-label">Deposit Revenue</span>
          <span className="tbk-summary-value">
            {formatTotals("deposits")}
          </span>
        </div>
      </div>

      {/* Filters */}
      <div className="tbk-payment-filters">
        <div className="tbk-filter-group">
          <label htmlFor="payment-status-filter" className="tbk-label">
            Status
          </label>
          <select
            id="payment-status-filter"
            className="tbk-select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All</option>
            <option value="succeeded">Completed</option>
            <option value="refunded">Refunded</option>
            <option value="partially_refunded">Partially Refunded</option>
            <option value="pending">Pending</option>
            <option value="authorized">Authorized</option>
            <option value="released">Released</option>
            <option value="failed">Failed</option>
          </select>
        </div>

        <div className="tbk-filter-group">
          <label htmlFor="payment-type-filter" className="tbk-label">
            Type
          </label>
          <select
            id="payment-type-filter"
            className="tbk-select"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="all">All</option>
            <option value="prepayment">Prepayments</option>
            <option value="deposit">Deposits</option>
            <option value="no_show_hold">No-Show Holds</option>
            <option value="cancellation_fee">Cancellation Fees</option>
          </select>
        </div>

        <div className="tbk-filter-group">
          <label htmlFor="payment-date-from" className="tbk-label">
            From
          </label>
          <input
            id="payment-date-from"
            type="date"
            className="tbk-input"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
          />
        </div>

        <div className="tbk-filter-group">
          <label htmlFor="payment-date-to" className="tbk-label">
            To
          </label>
          <input
            id="payment-date-to"
            type="date"
            className="tbk-input"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
          />
        </div>
      </div>

      {/* Table */}
      <div className="tbk-payment-table-wrapper">
        <table className="tbk-payment-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Customer</th>
              <th>Type</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Booking</th>
            </tr>
          </thead>
          <tbody>
            {filteredPayments.length === 0 ? (
              <tr>
                <td colSpan={6} className="tbk-empty-row">
                  No payments found.
                </td>
              </tr>
            ) : (
              filteredPayments.map((payment) => (
                <tr
                  key={payment.id}
                  className="tbk-payment-row"
                  onClick={() => onPaymentClick?.(payment)}
                >
                  <td>
                    {/* The click bubbles to the row, which is mouse-only */}
                    {onPaymentClick ? (
                      <button type="button" className="tbk-link-button">
                        {formatDate(payment.createdAt, timezone)}
                      </button>
                    ) : (
                      formatDate(payment.createdAt, timezone)
                    )}
                  </td>
                  <td>
                    {payment.customerName ?? payment.customerEmail ?? "—"}
                  </td>
                  <td>
                    <span
                      className={cn(
                        "tbk-payment-type-badge",
                        `tbk-payment-type-${payment.paymentType}`,
                      )}
                    >
                      {formatPaymentType(payment.paymentType)}
                    </span>
                  </td>
                  <td>{formatAmount(payment.amountCents, payment.currency)}</td>
                  <td>
                    <span
                      className={cn(
                        "tbk-payment-status-badge",
                        `tbk-payment-status-${payment.status}`,
                      )}
                    >
                      {formatStatus(payment.status)}
                    </span>
                  </td>
                  <td>
                    {onBookingClick ? (
                      <button
                        type="button"
                        className="tbk-link-button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onBookingClick(payment.bookingId);
                        }}
                      >
                        View
                      </button>
                    ) : (
                      payment.bookingId.slice(0, 8)
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface CurrencyTotals {
  currency: string;
  revenue: number;
  refunded: number;
  net: number;
  deposits: number;
}

function formatDate(date: Date, timezone?: string): string {
  return date.toLocaleDateString("en-US", { timeZone: timezone });
}

/** Calendar day in `timezone` as YYYY-MM-DD, comparable with a date input's value */
function toDateKey(date: Date, timezone?: string): string {
  const [m, d, y] = date
    .toLocaleDateString("en-US", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: timezone,
    })
    .split("/");
  return `${y}-${m}-${d}`;
}

function formatPaymentType(type: string): string {
  switch (type) {
    case "prepayment":
      return "Prepayment";
    case "deposit":
      return "Deposit";
    case "no_show_hold":
      return "No-Show Hold";
    case "cancellation_fee":
      return "Cancellation Fee";
    default:
      return type;
  }
}

function formatStatus(status: string): string {
  switch (status) {
    case "succeeded":
      return "Completed";
    case "partially_refunded":
      return "Partial Refund";
    case "refunded":
      return "Refunded";
    case "pending":
      return "Pending";
    case "failed":
      return "Failed";
    case "authorized":
      return "Authorized";
    case "released":
      return "Released";
    default:
      return status;
  }
}
