"use client";
import { useLayoutEffect, type RefObject } from "react";

/**
 * Grows a textarea to fit its text so nobody has to scroll inside a small box. Past `maxPx`
 * it stops growing and scrolls instead (`maxPx` may be a function, e.g. of the viewport).
 */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string, maxPx: number | (() => number)) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const max = typeof maxPx === "function" ? maxPx() : maxPx;
      el.style.height = "auto";
      const full = el.scrollHeight;
      el.style.height = `${Math.min(full, max)}px`;
      el.style.overflowY = full > max ? "auto" : "hidden";
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [ref, value, maxPx]);
}
