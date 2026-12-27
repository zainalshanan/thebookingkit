"use client";

import React from "react";
import { useForm, type FieldValues } from "react-hook-form";
import type { BookingQuestion } from "@thebookingkit/core";
import { cn } from "../utils/cn.js";

/** Data collected from the booking questions form */
export interface BookingFormData {
  /** Customer name (always required) */
  name: string;
  /** Customer email (always required) */
  email: string;
  /** Customer phone (optional) */
  phone?: string;
  /**
   * Custom question responses keyed by question key. `multi_select` answers are
   * arrays; a ticked checkbox is "Yes", an unticked one "".
   */
  responses: Record<string, string | string[]>;
}

/** Props for the BookingQuestions component */
export interface BookingQuestionsProps {
  /** Custom questions defined on the event type */
  questions?: BookingQuestion[];
  /**
   * Callback when form is submitted. If it returns a promise, the form stays
   * locked until it settles and shows the error if it rejects.
   */
  onSubmit: (data: BookingFormData) => void | Promise<void>;
  /** Whether the form is in a submitting state */
  isSubmitting?: boolean;
  /** Submit button text */
  submitLabel?: string;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

/**
 * Booking questions form that collects customer info and custom question responses.
 *
 * Always includes name and email fields. Renders dynamic custom questions
 * based on the event type configuration.
 *
 * @example
 * ```tsx
 * <BookingQuestions
 *   questions={eventType.customQuestions}
 *   onSubmit={handleBookingSubmit}
 * />
 * ```
 */
export function BookingQuestions({
  questions = [],
  onSubmit,
  isSubmitting: externalSubmitting = false,
  submitLabel = "Continue",
  className,
  style,
}: BookingQuestionsProps) {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting: internalSubmitting },
  } = useForm();
  const isSubmitting = externalSubmitting || internalSubmitting;

  const onFormSubmit = async (data: FieldValues) => {
    const responses: BookingFormData["responses"] = {};
    for (const q of questions) {
      responses[q.key] = toResponse(q, data[fieldName(q.key)]);
    }
    try {
      await onSubmit({
        name: data.name.trim(),
        email: data.email.trim(),
        phone: data.phone || undefined,
        responses,
      });
    } catch (err) {
      setError("root", {
        message:
          err instanceof Error && err.message ? err.message : "Something went wrong.",
      });
    }
  };

  return (
    <form
      className={cn("tbk-booking-questions", className)}
      style={style}
      onSubmit={handleSubmit(onFormSubmit)}
      noValidate
    >
      {/* Standard fields */}
      <div className="tbk-field">
        <label htmlFor="tbk-name" className="tbk-label">
          Name <span className="tbk-required">*</span>
        </label>
        <input
          id="tbk-name"
          type="text"
          className="tbk-input"
          autoComplete="name"
          {...register("name", {
            required: "Name is required",
            validate: (v: string) => v.trim() !== "" || "Name is required",
          })}
          aria-invalid={!!errors.name}
        />
        {errors.name && (
          <p className="tbk-error" role="alert">
            {errors.name.message as string}
          </p>
        )}
      </div>

      <div className="tbk-field">
        <label htmlFor="tbk-email" className="tbk-label">
          Email <span className="tbk-required">*</span>
        </label>
        <input
          id="tbk-email"
          type="email"
          className="tbk-input"
          autoComplete="email"
          {...register("email", {
            required: "Email is required",
            pattern: {
              value: /^\s*[^\s@]+@[^\s@]+\.[^\s@]+\s*$/,
              message: "Please enter a valid email address",
            },
          })}
          aria-invalid={!!errors.email}
        />
        {errors.email && (
          <p className="tbk-error" role="alert">
            {errors.email.message as string}
          </p>
        )}
      </div>

      <div className="tbk-field">
        <label htmlFor="tbk-phone" className="tbk-label">
          Phone
        </label>
        <input
          id="tbk-phone"
          type="tel"
          className="tbk-input"
          autoComplete="tel"
          {...register("phone", {
            pattern: {
              value: /^[+]?[\d\s()-]{7,20}$/,
              message: "Please enter a valid phone number",
            },
          })}
          aria-invalid={!!errors.phone}
        />
        {errors.phone && (
          <p className="tbk-error" role="alert">
            {errors.phone.message as string}
          </p>
        )}
      </div>

      {/* Custom questions */}
      {questions.map((q) => (
        <div key={q.key} className="tbk-field">
          {q.type === "multi_select" ? (
            <span id={`tbk-q-${q.key}-label`} className="tbk-label">
              {q.label}
              {q.isRequired && <span className="tbk-required"> *</span>}
            </span>
          ) : (
            <label htmlFor={`tbk-q-${q.key}`} className="tbk-label">
              {q.label}
              {q.isRequired && <span className="tbk-required"> *</span>}
            </label>
          )}
          {renderQuestionInput(q, register, errors)}
        </div>
      ))}

      {errors.root && (
        <div className="tbk-alert tbk-alert-error" role="alert">
          {errors.root.message}
        </div>
      )}

      <button
        type="submit"
        className="tbk-submit-button"
        disabled={isSubmitting}
      >
        {isSubmitting ? "Submitting..." : submitLabel}
      </button>
    </form>
  );
}

/**
 * Internal form name of a question. Question keys are free text: used directly,
 * "email" would overwrite the customer's email and "pet.name" would nest.
 */
function fieldName(key: string): string {
  return `q_${key.replace(/\W/g, (c) => `$${c.charCodeAt(0)}`)}`;
}

/** Turn a raw form value into the answer for a question */
function toResponse(q: BookingQuestion, value: unknown): string | string[] {
  if (q.type === "checkbox") return value ? "Yes" : "";
  if (q.type === "multi_select") {
    // A group with a single option yields its value or false, not an array
    return Array.isArray(value) ? value : value ? [String(value)] : [];
  }
  return String(value ?? "");
}

function renderQuestionInput(
  q: BookingQuestion,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  register: any,
  errors: Record<string, unknown>,
) {
  const name = fieldName(q.key);
  const validation = q.isRequired ? { required: `${q.label} is required` } : {};

  switch (q.type) {
    case "long_text":
      return (
        <>
          <textarea
            id={`tbk-q-${q.key}`}
            className="tbk-textarea"
            rows={3}
            {...register(name, validation)}
            aria-invalid={!!errors[name]}
          />
          {errors[name] ? (
            <p className="tbk-error" role="alert">
              {String((errors[name] as { message?: string })?.message ?? "")}
            </p>
          ) : null}
        </>
      );

    case "single_select":
      return (
        <>
          <select
            id={`tbk-q-${q.key}`}
            className="tbk-select"
            {...register(name, validation)}
            aria-invalid={!!errors[name]}
          >
            <option value="">Select...</option>
            {q.options?.map((opt: string) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
          {errors[name] ? (
            <p className="tbk-error" role="alert">
              {String((errors[name] as { message?: string })?.message ?? "")}
            </p>
          ) : null}
        </>
      );

    case "checkbox":
      return (
        <div className="tbk-checkbox-wrapper">
          <input
            id={`tbk-q-${q.key}`}
            type="checkbox"
            className="tbk-checkbox"
            {...register(name, validation)}
            aria-invalid={!!errors[name]}
          />
          {errors[name] ? (
            <p className="tbk-error" role="alert">
              {String((errors[name] as { message?: string })?.message ?? "")}
            </p>
          ) : null}
        </div>
      );

    case "number":
      return (
        <>
          <input
            id={`tbk-q-${q.key}`}
            type="number"
            className="tbk-input"
            {...register(name, {
              ...validation,
              validate: (v: string) =>
                !v || !isNaN(Number(v)) || "Must be a number",
            })}
            aria-invalid={!!errors[name]}
          />
          {errors[name] ? (
            <p className="tbk-error" role="alert">
              {String((errors[name] as { message?: string })?.message ?? "")}
            </p>
          ) : null}
        </>
      );

    case "email":
      return (
        <>
          <input
            id={`tbk-q-${q.key}`}
            type="email"
            className="tbk-input"
            {...register(name, {
              ...validation,
              pattern: {
                value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
                message: "Please enter a valid email address",
              },
            })}
            aria-invalid={!!errors[name]}
          />
          {errors[name] ? (
            <p className="tbk-error" role="alert">
              {String((errors[name] as { message?: string })?.message ?? "")}
            </p>
          ) : null}
        </>
      );

    case "phone":
      return (
        <>
          <input
            id={`tbk-q-${q.key}`}
            type="tel"
            className="tbk-input"
            {...register(name, {
              ...validation,
              pattern: {
                value: /^[+]?[\d\s()-]{7,20}$/,
                message: "Please enter a valid phone number",
              },
            })}
            aria-invalid={!!errors[name]}
          />
          {errors[name] ? (
            <p className="tbk-error" role="alert">
              {String((errors[name] as { message?: string })?.message ?? "")}
            </p>
          ) : null}
        </>
      );

    case "multi_select":
      return (
        <>
          <div
            className="tbk-checkbox-group"
            role="group"
            aria-labelledby={`tbk-q-${q.key}-label`}
          >
            {q.options?.map((opt: string) => (
              <label key={opt} className="tbk-checkbox-label">
                <input
                  type="checkbox"
                  className="tbk-checkbox"
                  value={opt}
                  {...register(name, validation)}
                />
                <span>{opt}</span>
              </label>
            ))}
          </div>
          {errors[name] ? (
            <p className="tbk-error" role="alert">
              {String((errors[name] as { message?: string })?.message ?? "")}
            </p>
          ) : null}
        </>
      );

    default: // short_text
      return (
        <>
          <input
            id={`tbk-q-${q.key}`}
            type="text"
            className="tbk-input"
            {...register(name, validation)}
            aria-invalid={!!errors[name]}
          />
          {errors[name] ? (
            <p className="tbk-error" role="alert">
              {String((errors[name] as { message?: string })?.message ?? "")}
            </p>
          ) : null}
        </>
      );
  }
}
