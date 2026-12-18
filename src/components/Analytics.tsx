"use client";

import { useEffect } from "react";
import posthog from "posthog-js";

/**
 * PostHog product analytics: page views and page leaves only.
 *
 * Off unless NEXT_PUBLIC_POSTHOG_KEY is set at build time. Events go through
 * our own /ingest rewrite (next.config.ts), so the strict CSP stays 'self'
 * and nothing is loaded from a third-party origin in the browser.
 *
 * Privacy: no wallet addresses or other identifiers are sent (no identify()),
 * no session recording, no surveys, no autocapture of clicks or inputs.
 */
const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;

let started = false;

export function Analytics() {
  useEffect(() => {
    if (!KEY || started) return;
    started = true;
    posthog.init(KEY, {
      api_host: "/ingest",
      ui_host: process.env.NEXT_PUBLIC_POSTHOG_HOST?.includes("eu.") ? "https://eu.posthog.com" : "https://us.posthog.com",
      capture_pageview: "history_change",
      capture_pageleave: true,
      autocapture: false,
      disable_session_recording: true,
      disable_surveys: true,
      person_profiles: "identified_only",
      respect_dnt: true,
    });
  }, []);
  return null;
}
