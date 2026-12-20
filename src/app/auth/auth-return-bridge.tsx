"use client";
import { useEffect } from "react";
import { legacyAuthDestination } from "@/lib/auth/feedback";

/** Legacy email links may return errors in a fragment, which the server cannot read. */
export function AuthReturnBridge() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const destination = legacyAuthDestination(params);
    if (destination) window.location.replace(destination);
  }, []);
  return null;
}
