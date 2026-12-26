"use client";

import { useState } from "react";
import {
  addDays,
  startOfDay,
  format,
  addMonths,
  subMonths,
  startOfMonth,
  endOfMonth,
  getDay,
  getDaysInMonth,
  isSameDay,
  isBefore,
} from "date-fns";
import type { Slot } from "@thebookingkit/core";
import { fetchSlots, createBooking, type BookingResult } from "@/lib/actions";
import {
  SERVICES,
  BARBER_SHOP,
  BOOKING_HORIZON_DAYS,
  BUFFER_MINUTES,
  FIELD_LIMITS,
  OPENING_HOURS,
  type Service,
} from "@/lib/constants";
import { useDemoAction } from "@/lib/use-demo-action";
import { DemoError } from "./demo-error";

type Step = "service" | "datetime" | "details" | "confirm" | "success";

interface FormData {
  name: string;
  email: string;
  phone: string;
  notes: string;
  responses: Record<string, string>;
}

export function CustomerBooking({ onApiCall }: { onApiCall?: (call: string) => void }) {
  const [step, setStep] = useState<Step>("service");
  const [selectedService, setSelectedService] = useState<Service | null>(null);
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null);
  const [formData, setFormData] = useState<FormData>({
    name: "",
    email: "",
    phone: "",
    notes: "",
    responses: {},
  });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [bookingResult, setBookingResult] = useState<BookingResult | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const date = selectedDate ? format(selectedDate, "yyyy-MM-dd") : null;
  const choosingTime = step === "datetime";

  // Leaving and re-entering this step reloads the list, so a slot that was
  // taken in the meantime (or by this customer) doesn't stay on offer.
  const {
    data: loaded,
    loading: loadingSlots,
    failed: slotsFailed,
    reload: reloadSlots,
  } = useDemoAction(
    choosingTime && selectedService && date
      ? async () => {
          onApiCall?.(
            `getAvailableSlots(rules, overrides, bookings, { start, end }, "${timezone}", { duration: ${selectedService.duration}, bufferBefore: ${BUFFER_MINUTES}, bufferAfter: ${BUFFER_MINUTES} })`,
          );
          return { date, slots: await fetchSlots(selectedService.slug, date, timezone) };
        }
      : null,
    [choosingTime, selectedService, date, timezone],
  );
  const slots = loaded && loaded.date === date && !loadingSlots ? loaded.slots : null;

  const handleServiceSelect = (service: Service) => {
    setSelectedService(service);
    setSelectedDate(null);
    setSelectedSlot(null);
    setBookingResult(null);
    // Each service asks its own questions
    setFormData((prev) => ({ ...prev, responses: {} }));
    setFormErrors({});
    setStep("datetime");
  };

  const handleSlotSelect = (slot: Slot) => {
    setSelectedSlot(slot);
    setBookingResult(null);
    setStep("details");
  };

  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};
    if (!formData.name.trim()) errors.name = "Name is required";
    if (!formData.email.trim()) errors.email = "Email is required";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) errors.email = "Invalid email";
    if (formData.phone.trim() && !/^[+]?[\d\s()-]{7,20}$/.test(formData.phone.trim()))
      errors.phone = "Invalid phone number";

    // Validate required custom questions
    for (const q of selectedService?.questions ?? []) {
      if (q.isRequired && !formData.responses[q.key]?.trim()) {
        errors[`q_${q.key}`] = `${q.label} is required`;
      }
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleDetailsSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (validateForm()) setStep("confirm");
  };

  const handleConfirm = async () => {
    if (!selectedService || !selectedSlot) return;
    setSubmitting(true);
    setBookingResult(null);
    onApiCall?.(`isSlotAvailable(rules, overrides, bookings, startTime, endTime, ${BUFFER_MINUTES}, ${BUFFER_MINUTES}) → createBooking(...)`);
    try {
      const result = await createBooking({
        serviceSlug: selectedService.slug,
        startTime: selectedSlot.startTime,
        customerName: formData.name,
        customerEmail: formData.email,
        customerPhone: formData.phone,
        notes: formData.notes,
        responses: formData.responses,
      });
      setBookingResult(result);
      if (result.success) setStep("success");
    } catch {
      setBookingResult({
        success: false,
        error: "We couldn't reach the server. Check your connection and try again.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartOver = () => {
    setStep("service");
    setSelectedService(null);
    setSelectedDate(null);
    setSelectedSlot(null);
    setFormData({ name: "", email: "", phone: "", notes: "", responses: {} });
    setFormErrors({});
    setBookingResult(null);
  };

  const stepIndex = ["service", "datetime", "details", "confirm", "success"].indexOf(step);
  const icons: Record<string, string> = {
    scissors: "\u2702\uFE0F",
    beard: "\u{1F9D4}",
    combo: "\u2728",
    razor: "\u{1FA92}",
    kids: "\u{1F466}",
    deluxe: "\u{1F451}",
  };

  return (
    <div>
      {step !== "success" && (
        <div className="step-bar">
          {["Service", "Date & Time", "Details", "Confirm"].map((label, i) => (
            <div
              key={label}
              className={`step-item ${i === stepIndex ? "active" : ""} ${i < stepIndex ? "done" : ""}`}
            >
              <div className="step-number">{i < stepIndex ? "\u2713" : i + 1}</div>
              <span className="step-label">{label}</span>
            </div>
          ))}
        </div>
      )}

      {/* Step 1: Service Selection */}
      {step === "service" && (
        <>
          <h2 className="section-title">Choose a Service</h2>
          <div className="services-grid">
            {SERVICES.map((service) => (
              <div
                key={service.slug}
                className="service-card"
                onClick={() => handleServiceSelect(service)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  handleServiceSelect(service);
                }}
              >
                <div className="service-icon">{icons[service.icon] ?? "\u2702\uFE0F"}</div>
                <h3>{service.title}</h3>
                <div className="service-meta">
                  <span className="service-duration">{service.duration} min</span>
                  <span className="service-price">${service.price}</span>
                </div>
                <p className="service-desc">{service.description}</p>
                {service.questions && service.questions.length > 0 && (
                  <span className="service-tag">Custom questions</span>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {/* Step 2: Date & Time */}
      {step === "datetime" && selectedService && (
        <div className="booking-section">
          <button className="btn-back" onClick={() => setStep("service")}>
            &larr; Services
          </button>
          <h2 className="section-title">
            {icons[selectedService.icon]} {selectedService.title}{" "}
            <span className="title-meta">{selectedService.duration} min &middot; ${selectedService.price}</span>
          </h2>

          <div className="datetime-layout">
            <div className="calendar-side">
              <MiniCalendar selectedDate={selectedDate} onSelect={setSelectedDate} />
              <p className="tz-label">Timezone: {timezone}</p>
            </div>

            <div className="slots-side" aria-live="polite">
              {!selectedDate && <p className="no-slots">Select a date to see available times</p>}
              {selectedDate && slotsFailed && <DemoError onRetry={reloadSlots} />}
              {selectedDate && !slotsFailed && !slots && <p className="loading-slots">Loading...</p>}
              {slots?.length === 0 && (
                <p className="no-slots">No times available on this date</p>
              )}
              {slots && slots.length > 0 && (
                <SlotList slots={slots} selectedSlot={selectedSlot} onSelect={handleSlotSelect} />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Step 3: Details */}
      {step === "details" && selectedService && selectedSlot && (
        <div className="booking-section">
          <button className="btn-back" onClick={() => setStep("datetime")}>
            &larr; Change time
          </button>
          <h2 className="section-title">Your Details</h2>

          <div className="selected-summary">
            <span>{selectedService.title}</span>
            <span>{formatSlotDisplay(selectedSlot)}</span>
          </div>

          <form className="booking-form" onSubmit={handleDetailsSubmit}>
            <div className="form-row">
              <div className="form-field">
                <label htmlFor="booking-name">
                  Name <span className="req">*</span>
                </label>
                <input
                  type="text"
                  id="booking-name"
                  autoComplete="name"
                  maxLength={FIELD_LIMITS.name}
                  aria-invalid={!!formErrors.name}
                  aria-describedby={formErrors.name ? "booking-name-error" : undefined}
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="Your full name"
                />
                {formErrors.name && <span className="form-error" id="booking-name-error" role="alert">{formErrors.name}</span>}
              </div>
              <div className="form-field">
                <label htmlFor="booking-email">
                  Email <span className="req">*</span>
                </label>
                <input
                  type="email"
                  id="booking-email"
                  autoComplete="email"
                  maxLength={FIELD_LIMITS.email}
                  aria-invalid={!!formErrors.email}
                  aria-describedby={formErrors.email ? "booking-email-error" : undefined}
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  placeholder="you@example.com"
                />
                {formErrors.email && <span className="form-error" id="booking-email-error" role="alert">{formErrors.email}</span>}
              </div>
            </div>
            <div className="form-row">
              <div className="form-field">
                <label htmlFor="booking-phone">Phone</label>
                <input
                  type="tel"
                  id="booking-phone"
                  autoComplete="tel"
                  maxLength={FIELD_LIMITS.phone}
                  aria-invalid={!!formErrors.phone}
                  aria-describedby={formErrors.phone ? "booking-phone-error" : undefined}
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  placeholder="(555) 123-4567"
                />
                {formErrors.phone && <span className="form-error" id="booking-phone-error" role="alert">{formErrors.phone}</span>}
              </div>
              <div className="form-field">
                <label htmlFor="booking-notes">Notes</label>
                <input
                  type="text"
                  id="booking-notes"
                  maxLength={FIELD_LIMITS.notes}
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  placeholder="Any special requests?"
                />
              </div>
            </div>

            {/* Custom Questions */}
            {selectedService.questions && selectedService.questions.length > 0 && (
              <div className="custom-questions">
                <h3>Additional Information</h3>
                {selectedService.questions.map((q) => (
                  <div className="form-field" key={q.key}>
                    <label htmlFor={`booking-q-${q.key}`}>
                      {q.label} {q.isRequired && <span className="req">*</span>}
                    </label>
                    {q.type === "single_select" ? (
                      <select
                        id={`booking-q-${q.key}`}
                        aria-invalid={!!formErrors[`q_${q.key}`]}
                        aria-describedby={formErrors[`q_${q.key}`] ? `booking-q-${q.key}-error` : undefined}
                        value={formData.responses[q.key] ?? ""}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            responses: { ...formData.responses, [q.key]: e.target.value },
                          })
                        }
                      >
                        <option value="">Select...</option>
                        {q.options?.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : q.type === "long_text" ? (
                      <textarea
                        id={`booking-q-${q.key}`}
                        aria-invalid={!!formErrors[`q_${q.key}`]}
                        aria-describedby={formErrors[`q_${q.key}`] ? `booking-q-${q.key}-error` : undefined}
                        value={formData.responses[q.key] ?? ""}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            responses: { ...formData.responses, [q.key]: e.target.value },
                          })
                        }
                        maxLength={FIELD_LIMITS.answer}
                        rows={3}
                        placeholder={`Enter ${q.label.toLowerCase()}`}
                      />
                    ) : (
                      <input
                        id={`booking-q-${q.key}`}
                        aria-invalid={!!formErrors[`q_${q.key}`]}
                        aria-describedby={formErrors[`q_${q.key}`] ? `booking-q-${q.key}-error` : undefined}
                        type={q.type === "number" ? "number" : "text"}
                        value={formData.responses[q.key] ?? ""}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            responses: { ...formData.responses, [q.key]: e.target.value },
                          })
                        }
                        placeholder={`Enter ${q.label.toLowerCase()}`}
                      />
                    )}
                    {formErrors[`q_${q.key}`] && (
                      <span className="form-error" id={`booking-q-${q.key}-error`} role="alert">
                        {formErrors[`q_${q.key}`]}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="button-row">
              <button type="submit" className="btn-primary">
                Review Booking
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Step 4: Confirm */}
      {step === "confirm" && selectedService && selectedSlot && (
        <div className="booking-section">
          <button className="btn-back" onClick={() => setStep("details")}>
            &larr; Edit details
          </button>
          <h2 className="section-title">Confirm Your Booking</h2>

          <div className="confirm-card">
            <div className="confirm-grid">
              <div className="confirm-item">
                <span className="confirm-label">Service</span>
                <span className="confirm-value">{selectedService.title}</span>
              </div>
              <div className="confirm-item">
                <span className="confirm-label">Duration</span>
                <span className="confirm-value">{selectedService.duration} min</span>
              </div>
              <div className="confirm-item">
                <span className="confirm-label">Price</span>
                <span className="confirm-value">${selectedService.price}</span>
              </div>
              <div className="confirm-item">
                <span className="confirm-label">Date & Time</span>
                <span className="confirm-value">{formatSlotDisplay(selectedSlot)}</span>
              </div>
              <div className="confirm-item">
                <span className="confirm-label">Barber</span>
                <span className="confirm-value">{BARBER_SHOP.provider}</span>
              </div>
              <div className="confirm-item">
                <span className="confirm-label">Location</span>
                <span className="confirm-value">{BARBER_SHOP.location}</span>
              </div>
              <div className="confirm-item">
                <span className="confirm-label">Name</span>
                <span className="confirm-value">{formData.name}</span>
              </div>
              <div className="confirm-item">
                <span className="confirm-label">Email</span>
                <span className="confirm-value">{formData.email}</span>
              </div>
              {formData.phone && (
                <div className="confirm-item">
                  <span className="confirm-label">Phone</span>
                  <span className="confirm-value">{formData.phone}</span>
                </div>
              )}
              {selectedService.questions
                ?.filter((q) => formData.responses[q.key]?.trim())
                .map((q) => (
                  <div className="confirm-item" key={q.key}>
                    <span className="confirm-label">{q.label}</span>
                    <span className="confirm-value">{formData.responses[q.key]}</span>
                  </div>
                ))}
              {formData.notes.trim() && (
                <div className="confirm-item">
                  <span className="confirm-label">Notes</span>
                  <span className="confirm-value">{formData.notes}</span>
                </div>
              )}
            </div>
          </div>

          {bookingResult && !bookingResult.success && (
            <div className="alert alert-error" role="alert">
              {bookingResult.error}{" "}
              {bookingResult.slotTaken && (
                <button type="button" className="alert-retry" onClick={() => setStep("datetime")}>
                  Choose another time
                </button>
              )}
            </div>
          )}

          <div className="button-row">
            <button className="btn-primary" onClick={handleConfirm} disabled={submitting}>
              {submitting ? "Booking..." : "Confirm Booking"}
            </button>
          </div>
        </div>
      )}

      {/* Step 5: Success */}
      {step === "success" && bookingResult?.success && (
        <div className="booking-section success-section">
          <div className="success-check">{"\u2713"}</div>
          <h2>Booking Confirmed!</h2>
          <p className="success-subtitle">
            A confirmation would be sent to <strong>{formData.email}</strong>
          </p>
          <div className="booking-id-badge">{bookingResult.bookingId}</div>

          <div className="confirm-card" style={{ marginTop: "1.5rem" }}>
            <div className="confirm-grid">
              <div className="confirm-item">
                <span className="confirm-label">Service</span>
                <span className="confirm-value">{selectedService?.title}</span>
              </div>
              <div className="confirm-item">
                <span className="confirm-label">Date & Time</span>
                <span className="confirm-value">{selectedSlot && formatSlotDisplay(selectedSlot)}</span>
              </div>
              <div className="confirm-item">
                <span className="confirm-label">Barber</span>
                <span className="confirm-value">{BARBER_SHOP.provider}</span>
              </div>
            </div>
          </div>

          <div className="button-row" style={{ justifyContent: "center", marginTop: "1.5rem" }}>
            <button className="btn-primary" onClick={handleStartOver}>
              Book Another Appointment
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mini Calendar
// ---------------------------------------------------------------------------

function MiniCalendar({
  selectedDate,
  onSelect,
}: {
  selectedDate: Date | null;
  onSelect: (date: Date) => void;
}) {
  const today = startOfDay(new Date());
  const maxDate = addDays(today, BOOKING_HORIZON_DAYS);
  const [viewMonth, setViewMonth] = useState(startOfMonth(today));

  const monthStart = startOfMonth(viewMonth);
  const daysInMonth = getDaysInMonth(viewMonth);
  const startDow = getDay(monthStart);

  const days: (Date | null)[] = [];
  for (let i = 0; i < startDow; i++) days.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    days.push(new Date(viewMonth.getFullYear(), viewMonth.getMonth(), d));
  }

  const canPrev = viewMonth > startOfMonth(today);
  const canNext = endOfMonth(viewMonth) < maxDate;

  return (
    <div className="calendar-container">
      <div className="calendar-nav">
        <button onClick={() => setViewMonth(subMonths(viewMonth, 1))} disabled={!canPrev} aria-label="Previous month">
          &lsaquo;
        </button>
        <span className="month-label">{format(viewMonth, "MMMM yyyy")}</span>
        <button onClick={() => setViewMonth(addMonths(viewMonth, 1))} disabled={!canNext} aria-label="Next month">
          &rsaquo;
        </button>
      </div>
      <div className="calendar-grid">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div key={d} className="day-header">
            {d}
          </div>
        ))}
        {days.map((day, i) => {
          if (!day) return <div key={`e-${i}`} className="day-cell empty" />;
          const isPast = isBefore(day, today);
          const isFuture = day > maxDate;
          const disabled = isPast || isFuture || !isShopOpenOn(day);
          const isToday = isSameDay(day, today);
          const isSelected = selectedDate ? isSameDay(day, selectedDate) : false;

          return (
            <button
              key={day.toISOString()}
              className={`day-cell ${isSelected ? "selected" : ""} ${isToday ? "today" : ""} ${isPast ? "past" : ""} ${disabled ? "disabled" : ""}`}
              disabled={disabled}
              aria-label={format(day, "EEEE, MMMM d")}
              aria-pressed={isSelected}
              onClick={() => onSelect(day)}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const shopHourFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: BARBER_SHOP.timezone,
  weekday: "short",
  hour: "numeric",
  hourCycle: "h23",
});
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Whether the shop is open at any point during the visitor's calendar day.
 *
 * The visitor's Sunday isn't always the shop's: Sunday morning in Tokyo is
 * still Saturday afternoon in Brooklyn.
 */
function isShopOpenOn(day: Date): boolean {
  for (let hour = 0; hour < 24; hour++) {
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour);
    const parts = shopHourFormat.formatToParts(at);
    const weekday = parts.find((p) => p.type === "weekday")?.value ?? "";
    const shopHour = Number(parts.find((p) => p.type === "hour")?.value);
    const hours = OPENING_HOURS[WEEKDAY_NAMES.indexOf(weekday)];
    if (hours && shopHour >= hours.open && shopHour < hours.close) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Slot List
// ---------------------------------------------------------------------------

function SlotList({
  slots,
  selectedSlot,
  onSelect,
}: {
  slots: Slot[];
  selectedSlot: Slot | null;
  onSelect: (slot: Slot) => void;
}) {
  const morning = slots.filter((s) => getHour(s) < 12);
  const afternoon = slots.filter((s) => getHour(s) >= 12 && getHour(s) < 17);
  const evening = slots.filter((s) => getHour(s) >= 17);

  const groups = [
    { label: "Morning", slots: morning },
    { label: "Afternoon", slots: afternoon },
    { label: "Evening", slots: evening },
  ].filter((g) => g.slots.length > 0);

  return (
    <div>
      <h3 className="slots-count">{slots.length} times available</h3>
      {groups.map((group) => (
        <div key={group.label}>
          <div className="slot-period-label">{group.label}</div>
          <div className="slot-grid">
            {group.slots.map((slot) => (
              <button
                key={slot.startTime}
                className={`slot-btn ${selectedSlot?.startTime === slot.startTime ? "selected" : ""}`}
                onClick={() => onSelect(slot)}
              >
                {formatTime(slot.localStart)}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function getHour(slot: Slot): number {
  return parseInt(slot.localStart.split("T")[1]?.split(":")[0] ?? "0", 10);
}

function formatTime(localStart: string): string {
  const timePart = localStart.split("T")[1];
  if (!timePart) return localStart;
  const [h, m] = timePart.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function formatSlotDisplay(slot: Slot): string {
  const date = new Date(slot.startTime);
  const dateStr = date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return `${dateStr} at ${formatTime(slot.localStart)}`;
}
