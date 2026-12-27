"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "../utils/cn.js";

/** Props for the KioskShell component */
export interface KioskShellProps {
  /** Child content (typically KioskCalendar + QueueManager) */
  children: React.ReactNode;
  /** Auto-lock timeout in minutes (0 = disabled) */
  autoLockMinutes?: number;
  /** PIN for unlocking (empty = no PIN required). Should be the raw PIN for comparison. */
  pin?: string;
  /** Called when fullscreen mode changes */
  onFullscreenChange?: (isFullscreen: boolean) => void;
  /** Additional CSS class name */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

/** Longest delay setTimeout supports; anything above fires immediately */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Full-screen kiosk wrapper with auto-lock and touch-optimized styles.
 *
 * Provides fullscreen toggle, Wake Lock API support, auto-dimming after
 * idle timeout, and PIN-based unlock for unauthorized access prevention.
 * Designed for tablets at reception desks.
 *
 * @example
 * ```tsx
 * <KioskShell autoLockMinutes={5} pin="1234">
 *   <KioskCalendar events={events} />
 * </KioskShell>
 * ```
 */
export function KioskShell({
  children,
  autoLockMinutes = 5,
  pin,
  onFullscreenChange,
  className,
  style,
}: KioskShellProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // NaN (an emptied setting) disables the timer instead of firing immediately
  const autoLockEnabled = autoLockMinutes > 0;
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  // Reset idle timer on interaction
  const resetIdleTimer = useCallback(() => {
    if (!autoLockEnabled) return;
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => {
      setIsLocked(true);
    }, Math.min(autoLockMinutes * 60 * 1000, MAX_TIMEOUT_MS));
  }, [autoLockEnabled, autoLockMinutes]);

  // Set up idle detection
  useEffect(() => {
    if (!autoLockEnabled) return;

    const events = ["mousedown", "mousemove", "keydown", "touchstart", "scroll"];
    const handler = () => resetIdleTimer();

    // Capture phase: scrolling a panel does not bubble up to the document
    const options = { passive: true, capture: true };
    events.forEach((e) => document.addEventListener(e, handler, options));
    resetIdleTimer();

    return () => {
      events.forEach((e) => document.removeEventListener(e, handler, options));
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    };
  }, [autoLockEnabled, resetIdleTimer]);

  // The overlay only covers the content. While locked, also keep keyboard and
  // assistive technology users out of it, and keep key presses from shortcuts
  // such as the calendar's arrow keys. Set as an attribute because React 18 does
  // not know `inert`.
  useEffect(() => {
    if (!isLocked) return;
    const covered = [toolbarRef.current, contentRef.current];
    covered.forEach((el) => el?.setAttribute("inert", ""));
    const blockKeys = (e: KeyboardEvent) => {
      if (e.key !== "F11" && !overlayRef.current?.contains(e.target as Node)) {
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", blockKeys, true);
    return () => {
      covered.forEach((el) => el?.removeAttribute("inert"));
      window.removeEventListener("keydown", blockKeys, true);
    };
  }, [isLocked]);

  // Request Wake Lock
  useEffect(() => {
    let unmounted = false;
    const requestWakeLock = async () => {
      try {
        if ("wakeLock" in navigator) {
          const lock = await navigator.wakeLock.request("screen");
          if (unmounted) void lock.release();
          else wakeLockRef.current = lock;
        }
      } catch {
        // Wake Lock not supported or denied
      }
    };

    requestWakeLock();

    // Re-acquire on visibility change
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        requestWakeLock();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      unmounted = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      wakeLockRef.current?.release();
    };
  }, []);

  // Fullscreen toggle. State and callback follow the "fullscreenchange" event
  // below, which also covers leaving fullscreen with Escape.
  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await containerRef.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen not supported
    }
  }, []);

  // F11 handler
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "F11") {
        e.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [toggleFullscreen]);

  // Track fullscreen changes from browser
  useEffect(() => {
    const handler = () => {
      const fs = !!document.fullscreenElement;
      setIsFullscreen(fs);
      onFullscreenChange?.(fs);
    };
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, [onFullscreenChange]);

  // Unlock handler
  const handleUnlock = () => {
    if (!pin || pinInput === pin) {
      setIsLocked(false);
      setPinInput("");
      setPinError(false);
      resetIdleTimer();
    } else {
      setPinError(true);
      setPinInput("");
    }
  };

  const isNumericPin = /^\d*$/.test(pin ?? "");

  const handlePinKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") handleUnlock();
  };

  return (
    <div
      ref={containerRef}
      className={cn(
        "tbk-kiosk-shell",
        isFullscreen && "tbk-kiosk-fullscreen",
        className,
      )}
      style={style}
    >
      {/* Lock Screen */}
      {isLocked && (
        <div
          ref={overlayRef}
          className="tbk-kiosk-lock-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Kiosk locked"
          onKeyDown={(e) => {
            if (e.key !== "F11") e.stopPropagation();
          }}
        >
          <div className="tbk-kiosk-lock-content">
            <div className="tbk-kiosk-lock-icon" aria-hidden="true">
              &#128274;
            </div>
            <h2 className="tbk-kiosk-lock-title">Kiosk Locked</h2>
            {pin ? (
              <>
                <p className="tbk-kiosk-lock-hint">Enter PIN to unlock</p>
                <div className="tbk-kiosk-pin-input">
                  <input
                    type="password"
                    inputMode={isNumericPin ? "numeric" : "text"}
                    autoComplete="off"
                    value={pinInput}
                    onChange={(e) => {
                      setPinInput(isNumericPin ? e.target.value.replace(/\D/g, "") : e.target.value);
                      setPinError(false);
                    }}
                    onKeyDown={handlePinKeyDown}
                    className={cn(
                      "tbk-input tbk-pin-field",
                      pinError && "tbk-pin-error",
                    )}
                    placeholder="****"
                    autoFocus
                    aria-label="PIN"
                  />
                  <button
                    type="button"
                    className="tbk-button-primary"
                    onClick={handleUnlock}
                  >
                    Unlock
                  </button>
                </div>
                {pinError && (
                  <p className="tbk-error" role="alert">Incorrect PIN</p>
                )}
              </>
            ) : (
              <button
                type="button"
                className="tbk-button-primary tbk-button-large"
                autoFocus
                onClick={() => {
                  setIsLocked(false);
                  resetIdleTimer();
                }}
              >
                Tap to Unlock
              </button>
            )}
          </div>
        </div>
      )}

      {/* Kiosk Toolbar */}
      <div ref={toolbarRef} className="tbk-kiosk-shell-toolbar">
        <button
          type="button"
          className="tbk-button-secondary tbk-button-small"
          onClick={toggleFullscreen}
          title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen (F11)"}
          aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
        >
          {isFullscreen ? "\u2715 Exit" : "\u26F6 Fullscreen"}
        </button>
        {autoLockEnabled && (
          <button
            type="button"
            className="tbk-button-secondary tbk-button-small"
            onClick={() => setIsLocked(true)}
            title="Lock kiosk"
            aria-label="Lock kiosk"
          >
            &#128274; Lock
          </button>
        )}
      </div>

      {/* Main Content */}
      <div ref={contentRef} className="tbk-kiosk-shell-content">{children}</div>
    </div>
  );
}
