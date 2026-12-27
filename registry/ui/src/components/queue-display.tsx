"use client";

import React, { useEffect, useRef, useState } from "react";
import { cn } from "../utils/cn.js";

/** A queue entry for display */
export interface QueueDisplayEntry {
  /** Queue entry ID */
  id: string;
  /** Queue position (1-based) */
  position: number;
  /** Customer first name (last name hidden for privacy) */
  customerFirstName: string;
  /** Service name */
  serviceName: string;
  /** Estimated wait in minutes */
  estimatedWaitMinutes: number;
  /** Current status */
  status: "queued" | "in_service";
}

/** Props for the QueueDisplay component */
export interface QueueDisplayProps {
  /** Current queue entries */
  entries: QueueDisplayEntry[];
  /** Whether the provider is accepting walk-ins */
  isAccepting: boolean;
  /** Provider display name */
  providerName?: string;
  /** Callback to refresh queue data */
  onRefresh?: () => Promise<QueueDisplayEntry[]>;
  /** Auto-refresh interval in seconds (default: 30) */
  refreshInterval?: number;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

/**
 * Public-facing auto-refreshing queue display.
 *
 * Shows current queue with positions, service types, and estimated wait times.
 * Designed for wall-mounted displays or customer-facing screens.
 *
 * @example
 * ```tsx
 * <QueueDisplay
 *   entries={queueEntries}
 *   isAccepting={true}
 *   providerName="Downtown Barber Shop"
 *   onRefresh={fetchQueueEntries}
 *   refreshInterval={15}
 * />
 * ```
 */
export function QueueDisplay({
  entries: initialEntries,
  isAccepting,
  providerName,
  onRefresh,
  refreshInterval = 30,
  className,
  style,
}: QueueDisplayProps) {
  const [entries, setEntries] = useState(initialEntries);
  // Set after mount: the server's clock would not match the browser's on hydration
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  /** Number of the newest result shown, so a slow older refresh cannot replace it */
  const shownSeq = useRef(0);
  const seq = useRef(0);

  // Sync with prop changes. Compared by content: a new array with the same
  // entries must not throw away what a refresh has loaded since.
  const initialEntriesKey = JSON.stringify(initialEntries);
  useEffect(() => {
    shownSeq.current = ++seq.current;
    setEntries(initialEntries);
    setLastUpdated(new Date());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialEntriesKey]);

  const onRefreshRef = useRef(onRefresh);
  useEffect(() => {
    onRefreshRef.current = onRefresh;
  });

  // Auto-refresh. The callback is read from a ref: with an inline function every
  // parent render would restart the interval, and it might never fire.
  const canRefresh = !!onRefresh && refreshInterval > 0;
  useEffect(() => {
    if (!canRefresh) return;

    const interval = setInterval(async () => {
      const current = ++seq.current;
      try {
        const updated = await onRefreshRef.current?.();
        if (!updated || current < shownSeq.current) return;
        shownSeq.current = current;
        setEntries(updated);
        setLastUpdated(new Date());
      } catch {
        // Keep the last known queue; "Updated" shows how old it is
      }
    }, refreshInterval * 1000);

    return () => clearInterval(interval);
  }, [canRefresh, refreshInterval]);

  const queuedEntries = entries.filter((e) => e.status === "queued");
  const inServiceEntries = entries.filter((e) => e.status === "in_service");

  return (
    <div className={cn("tbk-queue-display", className)} style={style}>
      {/* Header */}
      <div className="tbk-queue-header">
        {providerName && (
          <h2 className="tbk-queue-title">{providerName}</h2>
        )}
        <div
          className={cn(
            "tbk-queue-status-indicator",
            isAccepting
              ? "tbk-queue-accepting"
              : "tbk-queue-not-accepting",
          )}
        >
          <span
            className="tbk-queue-status-dot"
            aria-hidden="true"
          />
          {isAccepting ? "Accepting Walk-Ins" : "Not Accepting Walk-Ins"}
        </div>
      </div>

      {/* Now Serving */}
      {inServiceEntries.map((inService) => (
        <div key={inService.id} className="tbk-queue-now-serving">
          <span className="tbk-queue-now-label">Now Serving</span>
          <span className="tbk-queue-now-name">
            {inService.customerFirstName}
          </span>
          <span className="tbk-queue-now-service">
            {inService.serviceName}
          </span>
        </div>
      ))}

      {/* Queue List */}
      {queuedEntries.length > 0 ? (
        <div className="tbk-queue-list" role="list">
          <div className="tbk-queue-list-header">
            <span>#</span>
            <span>Customer</span>
            <span>Service</span>
            <span>Est. Wait</span>
          </div>
          {queuedEntries.map((entry) => (
            <div
              key={entry.id}
              className={cn(
                "tbk-queue-list-row",
                entry.estimatedWaitMinutes > 60 && "tbk-queue-overdue",
              )}
              role="listitem"
            >
              <span className="tbk-queue-position">{entry.position}</span>
              <span className="tbk-queue-name">
                {entry.customerFirstName}
              </span>
              <span className="tbk-queue-service">
                {entry.serviceName}
              </span>
              <span className="tbk-queue-wait">
                ~{entry.estimatedWaitMinutes} min
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="tbk-queue-empty">
          {isAccepting
            ? "No one in the queue — walk right in!"
            : "Queue is currently closed."}
        </div>
      )}

      {/* Footer */}
      <div className="tbk-queue-footer">
        <span className="tbk-queue-count">
          {queuedEntries.length} in queue
        </span>
        {lastUpdated && (
          <span className="tbk-queue-updated">
            Updated {lastUpdated.toLocaleTimeString("en-US", {
              hour: "numeric",
              minute: "2-digit",
            })}
          </span>
        )}
      </div>
    </div>
  );
}
