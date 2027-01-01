"use client";
/* Haptic "detents": a short tick when a control lands on a discrete stop (a category pill,
   a carousel slide). navigator.vibrate is Android/Chromium only — iOS Safari ignores it, so
   there it silently does nothing. Never fires when the visitor asked for reduced motion. */

export function hapticsSupported(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return false;
  try { if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false; } catch {}
  return true;
}

export function tick(ms = 8) {
  if (!hapticsSupported()) return;
  try { navigator.vibrate(ms); } catch {}
}
