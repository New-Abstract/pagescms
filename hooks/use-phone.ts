"use client";

import { useEffect, useState } from "react";

/**
 * Screen sizes the editor uses, in one place (Tailwind's breakpoints):
 * a phone is narrower than `sm`, a wide screen has room for the form and the
 * preview side by side (`xl`).
 */
export const PHONE_QUERY = "(max-width: 639px)";
export const WIDE_QUERY = "(min-width: 1280px)";
/**
 * The phone tap-to-edit view (big text box, simple bottom bar) starts below
 * `md`, wider than PHONE_QUERY. Keep it in step with `max-md:hidden` on the
 * preview toolbar in entry-preview.tsx.
 */
export const SHEET_QUERY = "(max-width: 767px)";

export const isPhoneScreen = () => typeof window !== "undefined" && window.matchMedia(PHONE_QUERY).matches;
export const isWideScreen = () => typeof window !== "undefined" && window.matchMedia(WIDE_QUERY).matches;

/** True on a phone-sized screen; follows rotating and resizing. */
export const useIsPhone = () => {
  const [isPhone, setIsPhone] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(PHONE_QUERY);
    const update = () => setIsPhone(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return isPhone;
};
