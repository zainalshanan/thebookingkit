"use client";

import { useState } from "react";

/**
 * Copy text to the clipboard and report "copied" for two seconds, but only
 * when the browser really allowed it.
 *
 * @returns Whether the last copy just succeeded, and the function that copies
 */
export function useCopy(): [copied: boolean, copy: (text: string) => Promise<void>] {
  const [copied, setCopied] = useState(false);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return; // Refused, or no clipboard outside https
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return [copied, copy];
}
