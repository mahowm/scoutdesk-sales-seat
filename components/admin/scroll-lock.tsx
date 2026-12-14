"use client";

import { usePageScrollLock } from "@/lib/admin/scroll-lock";

/** Put this inside a sheet, dialog or confirm. The lock ends when that overlay unmounts. */
export function PageScrollLock() {
  usePageScrollLock(true);
  return null;
}
