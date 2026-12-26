"use client";

import React, { useRef, useState, useCallback } from "react";
import { cn } from "../utils/cn.js";

/** Trigger option for the workflow builder */
export interface TriggerOption {
  value: string;
  label: string;
}

/** Action type option */
export interface ActionTypeOption {
  value: string;
  label: string;
}

/** A condition in the builder, the shape of the server's `WorkflowCondition` */
export interface BuilderCondition {
  field: string;
  operator: string;
  /** A list for the "in" operator, otherwise a single value */
  value: string | string[];
}

/**
 * An action in the builder: its type with the settings next to it, the shape of
 * the server's `WorkflowAction`, e.g. `{ type: "send_sms", to, body }`. Settings
 * the builder has no field for (webhook headers) are kept as they are.
 */
export interface BuilderAction {
  type: string;
  [setting: string]: unknown;
}

/** An action as this component saved it up to 0.5.0 */
export interface LegacyBuilderAction {
  type: string;
  config: Record<string, unknown>;
}

/**
 * The complete workflow form values. Pass them to `validateWorkflow()` from
 * `@thebookingkit/server` before storing them.
 */
export interface WorkflowFormValues {
  name: string;
  trigger: string;
  conditions: BuilderCondition[];
  actions: BuilderAction[];
  isActive: boolean;
}

/** Execution log entry for display */
export interface WorkflowLogDisplay {
  id: string;
  actionType: string;
  status: "success" | "error" | "skipped";
  error?: string;
  executedAt: Date;
  bookingId?: string;
}

/** Props for the WorkflowBuilder component */
export interface WorkflowBuilderProps {
  /**
   * Initial values for editing an existing workflow. Actions saved as
   * `{ type, config }` by earlier versions are read too, and saved flat.
   */
  initialValues?: Partial<Omit<WorkflowFormValues, "actions">> & {
    actions?: Array<BuilderAction | LegacyBuilderAction>;
  };
  /** Available trigger options */
  triggers?: TriggerOption[];
  /** Available action type options */
  actionTypes?: ActionTypeOption[];
  /** Available condition field options */
  conditionFields?: { value: string; label: string }[];
  /**
   * Called when the workflow is saved. If it returns a promise, the form stays
   * locked until it settles and a rejection is shown.
   */
  onSave: (values: WorkflowFormValues) => void | Promise<void>;
  /** Called when cancelled */
  onCancel?: () => void;
  /** Execution history logs */
  executionLogs?: WorkflowLogDisplay[];
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

const DEFAULT_TRIGGERS: TriggerOption[] = [
  { value: "booking_created", label: "Booking Created" },
  { value: "booking_confirmed", label: "Booking Confirmed" },
  { value: "booking_cancelled", label: "Booking Cancelled" },
  { value: "booking_rescheduled", label: "Booking Rescheduled" },
  { value: "before_event", label: "Before Event Start" },
  { value: "after_event", label: "After Event End" },
  { value: "payment_received", label: "Payment Received" },
  { value: "payment_failed", label: "Payment Failed" },
  { value: "deposit_collected", label: "Deposit Collected" },
  { value: "deposit_refunded", label: "Deposit Refunded" },
  { value: "no_show_confirmed", label: "No-Show Confirmed" },
  { value: "form_submitted", label: "Form Submitted" },
];

const DEFAULT_ACTION_TYPES: ActionTypeOption[] = [
  { value: "send_email", label: "Send Email" },
  { value: "send_sms", label: "Send SMS" },
  { value: "fire_webhook", label: "Fire Webhook" },
  { value: "update_status", label: "Update Status" },
  { value: "create_calendar_event", label: "Create Calendar Event" },
];

/**
 * Visual workflow builder for creating trigger-condition-action automations.
 *
 * Guides the user through 4 steps:
 * 1. Select trigger
 * 2. Add conditions (optional)
 * 3. Configure actions
 * 4. Toggle active/inactive
 *
 * @example
 * ```tsx
 * <WorkflowBuilder
 *   onSave={(values) => createWorkflow(values)}
 *   executionLogs={logs}
 * />
 * ```
 */
export function WorkflowBuilder(props: WorkflowBuilderProps) {
  // The fields are filled once per workflow: start over when another one is
  // edited or it finishes loading, but not when the parent merely re-renders.
  return <WorkflowForm key={JSON.stringify(props.initialValues)} {...props} />;
}

function WorkflowForm({
  initialValues,
  triggers = DEFAULT_TRIGGERS,
  actionTypes = DEFAULT_ACTION_TYPES,
  conditionFields = [
    { value: "eventTypeId", label: "Event Type" },
    { value: "status", label: "Booking Status" },
    { value: "customerEmail", label: "Customer Email" },
  ],
  onSave,
  onCancel,
  executionLogs,
  className,
  style,
}: WorkflowBuilderProps) {
  const [name, setName] = useState(initialValues?.name ?? "");
  const [trigger, setTrigger] = useState(
    initialValues?.trigger ?? triggers[0]?.value ?? "",
  );
  const [conditions, setConditions] = useState<BuilderCondition[]>(
    // An unconditional workflow can be stored as {} (the column's default)
    Array.isArray(initialValues?.conditions) ? initialValues.conditions : [],
  );
  const [actions, setActions] = useState<BuilderAction[]>(
    initialValues?.actions?.map(flattenAction) ?? [{ type: "send_email" }],
  );
  const [isActive, setIsActive] = useState(initialValues?.isActive ?? true);

  const addCondition = useCallback(() => {
    setConditions((prev) => [
      ...prev,
      { field: conditionFields[0]?.value ?? "", operator: "equals", value: "" },
    ]);
  }, [conditionFields]);

  const removeCondition = useCallback((index: number) => {
    setConditions((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const updateCondition = useCallback(
    (index: number, updates: Partial<BuilderCondition>) => {
      setConditions((prev) =>
        prev.map((c, i) => (i === index ? { ...c, ...updates } : c)),
      );
    },
    [],
  );

  const addAction = useCallback(() => {
    setActions((prev) => [
      ...prev,
      { type: actionTypes[0]?.value ?? "send_email" },
    ]);
  }, [actionTypes]);

  const removeAction = useCallback((index: number) => {
    setActions((prev) => prev.filter((_, i) => i !== index));
  }, []);

  // Another type has other settings, so nothing is carried over
  const changeActionType = useCallback((index: number, type: string) => {
    setActions((prev) => prev.map((a, i) => (i === index ? { type } : a)));
  }, []);

  const updateActionConfig = useCallback(
    (index: number, key: string, value: string) => {
      setActions((prev) =>
        prev.map((a, i) => (i === index ? { ...a, [key]: value } : a)),
      );
    },
    [],
  );

  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const inFlight = useRef(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;

    const invalid = actions.findIndex((action) => actionProblem(action) !== null);
    if (invalid !== -1) {
      setError(`Action ${invalid + 1} ${actionProblem(actions[invalid])}`);
      return;
    }

    inFlight.current = true;
    setIsSaving(true);
    setError(null);
    try {
      await onSave({
        name,
        trigger,
        conditions: conditions.map(normalizeCondition),
        actions,
        isActive,
      });
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : "The workflow could not be saved.",
      );
    } finally {
      inFlight.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div className={cn("tbk-workflow-builder", className)} style={style}>
      <form onSubmit={handleSubmit}>
        {/* Workflow Name */}
        <div className="tbk-field">
          <label htmlFor="wf-name" className="tbk-label">
            Workflow Name
          </label>
          <input
            id="wf-name"
            type="text"
            className="tbk-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Send confirmation email"
            required
          />
        </div>

        {/* Step 1: Trigger */}
        <fieldset className="tbk-fieldset">
          <legend className="tbk-legend">1. Trigger</legend>
          <select
            className="tbk-select"
            aria-label="Trigger"
            value={trigger}
            onChange={(e) => setTrigger(e.target.value)}
          >
            {triggers.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </fieldset>

        {/* Step 2: Conditions */}
        <fieldset className="tbk-fieldset">
          <legend className="tbk-legend">2. Conditions (optional)</legend>
          {conditions.map((condition, idx) => (
            <div key={idx} className="tbk-condition-row">
              <select
                className="tbk-select"
                aria-label={`Condition ${idx + 1} field`}
                value={condition.field}
                onChange={(e) =>
                  updateCondition(idx, { field: e.target.value })
                }
              >
                {conditionFields.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>

              <select
                className="tbk-select"
                aria-label={`Condition ${idx + 1} operator`}
                value={condition.operator}
                onChange={(e) =>
                  updateCondition(idx, { operator: e.target.value })
                }
              >
                <option value="equals">equals</option>
                <option value="not_equals">not equals</option>
                <option value="contains">contains</option>
                <option value="in">is one of</option>
              </select>

              <input
                type="text"
                className="tbk-input"
                value={
                  Array.isArray(condition.value)
                    ? condition.value.join(", ")
                    : condition.value
                }
                onChange={(e) =>
                  updateCondition(idx, { value: e.target.value })
                }
                placeholder={
                  condition.operator === "in" ? "Values, separated by commas" : "Value"
                }
                aria-label={`Condition ${idx + 1} value`}
              />

              <button
                type="button"
                className="tbk-button-danger"
                onClick={() => removeCondition(idx)}
                aria-label={`Remove condition ${idx + 1}`}
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            className="tbk-button-secondary"
            onClick={addCondition}
          >
            Add Condition
          </button>
        </fieldset>

        {/* Step 3: Actions */}
        <fieldset className="tbk-fieldset">
          <legend className="tbk-legend">3. Actions</legend>
          {actions.map((action, idx) => (
            <div key={idx} className="tbk-action-card">
              <div className="tbk-action-header">
                <select
                  className="tbk-select"
                  aria-label={`Action ${idx + 1} type`}
                  value={action.type}
                  onChange={(e) => changeActionType(idx, e.target.value)}
                >
                  {actionTypes.map((at) => (
                    <option key={at.value} value={at.value}>
                      {at.label}
                    </option>
                  ))}
                </select>

                {actions.length > 1 && (
                  <button
                    type="button"
                    className="tbk-button-danger"
                    onClick={() => removeAction(idx)}
                    aria-label={`Remove action ${idx + 1}`}
                  >
                    Remove
                  </button>
                )}
              </div>

              {/* Action-specific config fields */}
              {action.type === "send_email" && (
                <div className="tbk-action-config">
                  <input
                    type="text"
                    className="tbk-input"
                    placeholder="To (customer, host, or email)"
                    aria-label={`Action ${idx + 1} recipient`}
                    value={setting(action, "to")}
                    onChange={(e) =>
                      updateActionConfig(idx, "to", e.target.value)
                    }
                  />
                  <input
                    type="text"
                    className="tbk-input"
                    placeholder="Subject"
                    aria-label={`Action ${idx + 1} subject`}
                    value={setting(action, "subject")}
                    onChange={(e) =>
                      updateActionConfig(idx, "subject", e.target.value)
                    }
                  />
                  <textarea
                    className="tbk-textarea"
                    placeholder="Body template (use {booking.title}, {attendee.name}, etc.)"
                    aria-label={`Action ${idx + 1} body`}
                    value={setting(action, "body")}
                    onChange={(e) =>
                      updateActionConfig(idx, "body", e.target.value)
                    }
                  />
                </div>
              )}

              {action.type === "send_sms" && (
                <div className="tbk-action-config">
                  <input
                    type="text"
                    className="tbk-input"
                    placeholder="To (phone number or field key)"
                    aria-label={`Action ${idx + 1} recipient`}
                    value={setting(action, "to")}
                    onChange={(e) =>
                      updateActionConfig(idx, "to", e.target.value)
                    }
                  />
                  <textarea
                    className="tbk-textarea"
                    placeholder="Message template"
                    aria-label={`Action ${idx + 1} message`}
                    value={setting(action, "body")}
                    onChange={(e) =>
                      updateActionConfig(idx, "body", e.target.value)
                    }
                  />
                </div>
              )}

              {action.type === "fire_webhook" && (
                <div className="tbk-action-config">
                  <input
                    type="url"
                    className="tbk-input"
                    placeholder="Webhook URL"
                    aria-label={`Action ${idx + 1} webhook URL`}
                    value={setting(action, "url")}
                    onChange={(e) =>
                      updateActionConfig(idx, "url", e.target.value)
                    }
                  />
                </div>
              )}

              {action.type === "update_status" && (
                <div className="tbk-action-config">
                  <select
                    className="tbk-select"
                    aria-label={`Action ${idx + 1} status`}
                    value={setting(action, "status")}
                    onChange={(e) =>
                      updateActionConfig(idx, "status", e.target.value)
                    }
                  >
                    <option value="">Select status...</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="cancelled">Cancelled</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
              )}
            </div>
          ))}
          <button
            type="button"
            className="tbk-button-secondary"
            onClick={addAction}
          >
            Add Action
          </button>
        </fieldset>

        {/* Step 4: Active toggle */}
        <div className="tbk-field">
          <label className="tbk-checkbox-label">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            <span>Active</span>
          </label>
        </div>

        {error && (
          <div className="tbk-alert tbk-alert-error" role="alert">
            {error}
          </div>
        )}

        {/* Submit */}
        <div className="tbk-form-actions">
          <button type="submit" className="tbk-button-primary" disabled={isSaving}>
            {isSaving ? "Saving..." : "Save Workflow"}
          </button>
          {onCancel && (
            <button
              type="button"
              className="tbk-button-secondary"
              onClick={onCancel}
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      {/* Execution History */}
      {executionLogs && executionLogs.length > 0 && (
        <div className="tbk-workflow-logs">
          <h4>Execution History</h4>
          <table className="tbk-workflow-logs-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Action</th>
                <th>Status</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {executionLogs.map((log) => (
                <tr key={log.id}>
                  <td>{log.executedAt.toLocaleString()}</td>
                  <td>{log.actionType}</td>
                  <td>
                    <span
                      className={cn(
                        "tbk-log-status",
                        `tbk-log-status-${log.status}`,
                      )}
                    >
                      {log.status}
                    </span>
                  </td>
                  <td>{log.error ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** A setting as text for its form field */
function setting(action: BuilderAction, key: string): string {
  const value = action[key];
  return typeof value === "string" ? value : "";
}

/** Read an action saved as `{ type, config }` as well as a flat one */
function flattenAction(action: BuilderAction | LegacyBuilderAction): BuilderAction {
  const { config, ...rest } = action;
  return typeof config === "object" && config !== null ? { ...config, ...rest } : { ...action };
}

/** "is one of" takes a list; the other operators a single value */
function normalizeCondition(condition: BuilderCondition): BuilderCondition {
  const { operator, value } = condition;
  if (operator === "in" && !Array.isArray(value)) {
    return { ...condition, value: value.split(",").map((v) => v.trim()).filter(Boolean) };
  }
  if (operator !== "in" && Array.isArray(value)) {
    return { ...condition, value: value.join(", ") };
  }
  return condition;
}

/** What a built-in action still needs, by the same rules the server applies */
function actionProblem(action: BuilderAction): string | null {
  const config = {
    to: setting(action, "to"),
    subject: setting(action, "subject"),
    body: setting(action, "body"),
    url: setting(action, "url"),
    status: setting(action, "status"),
  };
  switch (action.type) {
    case "send_email":
      return config.to && config.subject && config.body
        ? null
        : "needs a recipient, a subject and a body.";
    case "send_sms":
      return config.to && config.body ? null : "needs a recipient and a message.";
    case "fire_webhook":
      return /^https:\/\/./i.test(config.url)
        ? null
        : "needs a webhook URL that starts with https://";
    case "update_status":
      return config.status ? null : "needs a status.";
    default:
      return null;
  }
}
