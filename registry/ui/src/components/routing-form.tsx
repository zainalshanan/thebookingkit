"use client";

import React from "react";
import { useForm, type FieldValues } from "react-hook-form";
import { cn } from "../utils/cn.js";

/** Routing form field definition */
export interface RoutingFormField {
  key: string;
  label: string;
  type: "dropdown" | "text" | "radio" | "checkbox";
  options?: string[];
  required?: boolean;
  placeholder?: string;
}

/** Props for the RoutingForm component */
export interface RoutingFormProps {
  /** Form title */
  title: string;
  /** Optional description */
  description?: string;
  /** Form fields to render */
  fields: RoutingFormField[];
  /**
   * Called with the customer's responses. Checkbox answers are always arrays;
   * unanswered fields are left out. If it returns a promise, the form stays
   * locked until it settles and a rejection is shown.
   */
  onSubmit: (responses: Record<string, string | string[]>) => void | Promise<void>;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

/**
 * Customer-facing routing form that collects responses to determine
 * the correct event type or provider for booking.
 *
 * On submission, the parent component evaluates routing rules and
 * transitions to the BookingCalendar for the matched event type.
 *
 * @example
 * ```tsx
 * <RoutingForm
 *   title="Find Your Service"
 *   fields={routingFormFields}
 *   onSubmit={(responses) => {
 *     const result = evaluateRoutingRules(form, responses);
 *     router.push(`/book/${result.eventTypeId}`);
 *   }}
 * />
 * ```
 */
export function RoutingForm({
  title,
  description,
  fields,
  onSubmit,
  className,
  style,
}: RoutingFormProps) {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm();

  const handleFormSubmit = async (data: FieldValues) => {
    const responses: Record<string, string | string[]> = {};
    for (const field of fields) {
      let value = data[fieldName(field.key)];
      // A group with a single option yields its value or false, not an array
      if (field.type === "checkbox" && value && !Array.isArray(value)) value = [value];
      if (value && value.length > 0) {
        responses[field.key] = value;
      }
    }
    try {
      await onSubmit(responses);
    } catch (err) {
      setError("root", {
        message:
          err instanceof Error && err.message ? err.message : "Something went wrong.",
      });
    }
  };

  return (
    <form
      className={cn("tbk-routing-form", className)}
      style={style}
      onSubmit={handleSubmit(handleFormSubmit)}
      noValidate
    >
      <h2>{title}</h2>
      {description && <p className="tbk-form-description">{description}</p>}

      {fields.map((field) => (
        <div key={field.key} className="tbk-field">
          {field.type === "radio" || field.type === "checkbox" ? (
            <span id={`rf-${field.key}-label`} className="tbk-label">
              {field.label}
              {field.required && <span aria-hidden="true"> *</span>}
            </span>
          ) : (
            <label htmlFor={`rf-${field.key}`} className="tbk-label">
              {field.label}
              {field.required && <span aria-hidden="true"> *</span>}
            </label>
          )}

          {field.type === "text" && (
            <input
              id={`rf-${field.key}`}
              type="text"
              className="tbk-input"
              placeholder={field.placeholder}
              {...register(fieldName(field.key), {
                required: field.required ? `${field.label} is required` : false,
              })}
            />
          )}

          {field.type === "dropdown" && (
            <select
              id={`rf-${field.key}`}
              className="tbk-select"
              {...register(fieldName(field.key), {
                required: field.required ? `${field.label} is required` : false,
              })}
            >
              <option value="">Select...</option>
              {field.options?.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          )}

          {field.type === "radio" && (
            <div
              className="tbk-radio-group"
              role="radiogroup"
              aria-labelledby={`rf-${field.key}-label`}
            >
              {field.options?.map((opt) => (
                <label key={opt} className="tbk-radio-label">
                  <input
                    type="radio"
                    value={opt}
                    {...register(fieldName(field.key), {
                      required: field.required
                        ? `${field.label} is required`
                        : false,
                    })}
                  />
                  <span>{opt}</span>
                </label>
              ))}
            </div>
          )}

          {field.type === "checkbox" && (
            <div
              className="tbk-checkbox-group"
              role="group"
              aria-labelledby={`rf-${field.key}-label`}
            >
              {field.options?.map((opt) => (
                <label key={opt} className="tbk-checkbox-label">
                  <input
                    type="checkbox"
                    value={opt}
                    {...register(fieldName(field.key), {
                      required: field.required
                        ? `${field.label} is required`
                        : false,
                    })}
                  />
                  <span>{opt}</span>
                </label>
              ))}
            </div>
          )}

          {errors[fieldName(field.key)] ? (
            <p className="tbk-error" role="alert">
              {errors[fieldName(field.key)]?.message as string}
            </p>
          ) : null}
        </div>
      ))}

      {errors.root && (
        <div className="tbk-alert tbk-alert-error" role="alert">
          {errors.root.message}
        </div>
      )}

      <button type="submit" className="tbk-button-primary" disabled={isSubmitting}>
        Continue
      </button>
    </form>
  );
}

/** Internal form name of a field. Keys are free text; "a.b" would nest. */
function fieldName(key: string): string {
  return `f_${key.replace(/\W/g, (c) => `$${c.charCodeAt(0)}`)}`;
}
