"use client";

import React, { useId, useRef, useState, useCallback } from "react";
import { cn } from "../utils/cn.js";

/** A webhook delivery log entry */
export interface WebhookDeliveryLog {
  id: string;
  trigger: string;
  responseCode: number | null;
  success: boolean;
  deliveredAt: Date;
  error?: string;
}

/** A webhook subscription for display */
export interface WebhookDisplay {
  id: string;
  subscriberUrl: string;
  triggers: string[];
  isActive: boolean;
  hasSecret: boolean;
  deliveries?: WebhookDeliveryLog[];
}

/** Props for the WebhookManager component */
export interface WebhookManagerProps {
  /** Webhook subscriptions to display */
  webhooks: WebhookDisplay[];
  /**
   * Called when creating a new webhook. If it returns a promise, the form stays
   * open until it resolves and keeps its input if it rejects.
   */
  onCreate?: (data: {
    subscriberUrl: string;
    triggers: string[];
    secret?: string;
  }) => void | Promise<void>;
  /** Called when toggling a webhook's active state */
  onToggle?: (webhookId: string, active: boolean) => void;
  /** Called when deleting a webhook */
  onDelete?: (webhookId: string) => void;
  /** Called when sending a test payload */
  onTest?: (webhookId: string) => void;
  /** Available trigger options */
  availableTriggers?: { value: string; label: string }[];
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

const DEFAULT_AVAILABLE_TRIGGERS = [
  { value: "BOOKING_CREATED", label: "Booking Created" },
  { value: "BOOKING_CONFIRMED", label: "Booking Confirmed" },
  { value: "BOOKING_COMPLETED", label: "Booking Completed" },
  { value: "BOOKING_CANCELLED", label: "Booking Cancelled" },
  { value: "BOOKING_RESCHEDULED", label: "Booking Rescheduled" },
  { value: "BOOKING_REJECTED", label: "Booking Rejected" },
  { value: "BOOKING_PAID", label: "Booking Paid" },
  { value: "PAYMENT_REFUNDED", label: "Payment Refunded" },
  { value: "BOOKING_NO_SHOW", label: "Booking No-Show" },
  { value: "RECURRING_SERIES_CREATED", label: "Recurring Series Created" },
  { value: "OCCURRENCE_RESCHEDULED", label: "Occurrence Rescheduled" },
  { value: "OCCURRENCE_CANCELLED", label: "Occurrence Cancelled" },
  { value: "RESOURCE_BOOKED", label: "Resource Booked" },
  { value: "RESOURCE_RELEASED", label: "Resource Released" },
  { value: "SLOT_RELEASED", label: "Slot Released" },
  { value: "WALK_IN_ADDED", label: "Walk-In Added" },
  { value: "WALK_IN_STARTED", label: "Walk-In Started" },
  { value: "WALK_IN_COMPLETED", label: "Walk-In Completed" },
  { value: "WALK_IN_CANCELLED", label: "Walk-In Cancelled" },
  { value: "FORM_SUBMITTED", label: "Form Submitted" },
  { value: "OOO_CREATED", label: "Out of Office Created" },
];

/**
 * Admin component for managing webhook subscriptions and viewing delivery history.
 *
 * @example
 * ```tsx
 * <WebhookManager
 *   webhooks={webhooks}
 *   onCreate={(data) => createWebhook(data)}
 *   onToggle={(id, active) => toggleWebhook(id, active)}
 *   onTest={(id) => testWebhook(id)}
 * />
 * ```
 */
export function WebhookManager({
  webhooks,
  onCreate,
  onToggle,
  onDelete,
  onTest,
  availableTriggers = DEFAULT_AVAILABLE_TRIGGERS,
  className,
  style,
}: WebhookManagerProps) {
  const [showForm, setShowForm] = useState(false);
  const [newUrl, setNewUrl] = useState("");
  const [newSecret, setNewSecret] = useState("");
  const [selectedTriggers, setSelectedTriggers] = useState<string[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const inFlight = useRef(false);
  const triggersId = useId();

  // Nothing typed, least of all the secret, outlives the form
  const closeForm = () => {
    setNewUrl("");
    setNewSecret("");
    setSelectedTriggers([]);
    setError(null);
    setShowForm(false);
  };

  const handleTriggerToggle = useCallback((trigger: string) => {
    setSelectedTriggers((prev) =>
      prev.includes(trigger)
        ? prev.filter((t) => t !== trigger)
        : [...prev, trigger],
    );
  }, []);

  const handleCreate = async () => {
    const subscriberUrl = newUrl.trim();
    if (!subscriberUrl || selectedTriggers.length === 0 || inFlight.current) return;
    if (!isHttpsUrl(subscriberUrl)) {
      setError("Enter a full URL that starts with https://");
      return;
    }

    inFlight.current = true;
    setIsCreating(true);
    setError(null);
    try {
      await onCreate?.({
        subscriberUrl,
        triggers: selectedTriggers,
        secret: newSecret || undefined,
      });
      closeForm();
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : "The webhook could not be created.",
      );
    } finally {
      inFlight.current = false;
      setIsCreating(false);
    }
  };

  return (
    <div className={cn("tbk-webhook-manager", className)} style={style}>
      <div className="tbk-webhook-header">
        <h3>Webhooks</h3>
        {onCreate && (
          <button
            type="button"
            className="tbk-button-primary"
            onClick={showForm ? closeForm : () => setShowForm(true)}
            disabled={isCreating}
          >
            {showForm ? "Cancel" : "Add Webhook"}
          </button>
        )}
      </div>

      {/* Create form */}
      {showForm && (
        <div className="tbk-webhook-form">
          <div className="tbk-field">
            <label htmlFor="wh-url" className="tbk-label">
              Endpoint URL
            </label>
            <input
              id="wh-url"
              type="url"
              className="tbk-input"
              placeholder="https://your-api.com/webhooks"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
            />
          </div>

          <div className="tbk-field">
            <label htmlFor="wh-secret" className="tbk-label">
              Secret (optional)
            </label>
            <input
              id="wh-secret"
              type="password"
              autoComplete="new-password"
              className="tbk-input"
              placeholder="whsec_..."
              value={newSecret}
              onChange={(e) => setNewSecret(e.target.value)}
            />
          </div>

          <div className="tbk-field">
            <span id={triggersId} className="tbk-label">Triggers</span>
            <div className="tbk-checkbox-group" role="group" aria-labelledby={triggersId}>
              {availableTriggers.map((t) => (
                <label key={t.value} className="tbk-checkbox-label">
                  <input
                    type="checkbox"
                    checked={selectedTriggers.includes(t.value)}
                    onChange={() => handleTriggerToggle(t.value)}
                  />
                  <span>{t.label}</span>
                </label>
              ))}
            </div>
          </div>

          {error && (
            <p className="tbk-error" role="alert">{error}</p>
          )}

          <button
            type="button"
            className="tbk-button-primary"
            onClick={handleCreate}
            disabled={!newUrl || selectedTriggers.length === 0 || isCreating}
          >
            {isCreating ? "Creating..." : "Create Webhook"}
          </button>
        </div>
      )}

      {/* Webhook list */}
      <div className="tbk-webhook-list">
        {webhooks.length === 0 ? (
          <p className="tbk-empty-state">
            No webhook subscriptions configured.
          </p>
        ) : (
          webhooks.map((webhook) => (
            <div
              key={webhook.id}
              className={cn(
                "tbk-webhook-card",
                !webhook.isActive && "tbk-webhook-inactive",
              )}
            >
              <div className="tbk-webhook-card-header">
                <div className="tbk-webhook-url">
                  <code>{webhook.subscriberUrl}</code>
                  {webhook.hasSecret && (
                    <span className="tbk-badge">Signed</span>
                  )}
                </div>
                <div className="tbk-webhook-actions">
                  {onTest && (
                    <button
                      type="button"
                      className="tbk-button-secondary"
                      onClick={() => onTest(webhook.id)}
                    >
                      Test
                    </button>
                  )}
                  {onToggle && (
                    <button
                      type="button"
                      className="tbk-button-secondary"
                      onClick={() =>
                        onToggle(webhook.id, !webhook.isActive)
                      }
                    >
                      {webhook.isActive ? "Disable" : "Enable"}
                    </button>
                  )}
                  {onDelete && (
                    <button
                      type="button"
                      className="tbk-button-danger"
                      onClick={() => onDelete(webhook.id)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>

              <div className="tbk-webhook-triggers">
                {webhook.triggers.map((t) => (
                  <span key={t} className="tbk-badge">
                    {t}
                  </span>
                ))}
              </div>

              {/* Delivery history toggle */}
              {webhook.deliveries && webhook.deliveries.length > 0 && (
                <>
                  <button
                    type="button"
                    className="tbk-link-button"
                    onClick={() =>
                      setExpandedId(
                        expandedId === webhook.id ? null : webhook.id,
                      )
                    }
                  >
                    {expandedId === webhook.id
                      ? "Hide delivery history"
                      : `Show delivery history (${webhook.deliveries.length})`}
                  </button>

                  {expandedId === webhook.id && (
                    <table className="tbk-webhook-deliveries-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Trigger</th>
                          <th>Status</th>
                          <th>Code</th>
                          <th>Error</th>
                        </tr>
                      </thead>
                      <tbody>
                        {webhook.deliveries.map((d) => (
                          <tr key={d.id}>
                            <td>{d.deliveredAt.toLocaleString()}</td>
                            <td>{d.trigger}</td>
                            <td>
                              <span
                                className={cn(
                                  "tbk-delivery-status",
                                  d.success
                                    ? "tbk-delivery-success"
                                    : "tbk-delivery-failed",
                                )}
                              >
                                {d.success ? "Success" : "Failed"}
                              </span>
                            </td>
                            <td>{d.responseCode ?? "—"}</td>
                            <td>{d.error ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}
