import type { Metadata } from "next";

/** Child titles render as "<Page> · Scout Desk" via the root template. */
export function pageTitle(title: string): Metadata {
  return { title };
}
