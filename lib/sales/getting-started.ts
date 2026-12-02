import { BRAND_NAME } from "@/lib/brand";

export type StartCard = {
  id: "profile" | "scout" | "leads";
  title: string;
  detail: string;
  href: string;
  action: string;
  done: boolean;
};

const REQUIRED_STILL_NEEDED: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /^(display[_\s-]?name|name)$/i, label: "name" },
  { pattern: /^job[_\s-]?title$/i, label: "job title" },
  { pattern: /^(area[_\s-]?covered|your area|area)$/i, label: "area" },
];

/** The setup list only names required fields. LinkedIn is optional, so it stays off this list. */
export function stillNeededLabels(missing: string[] | null | undefined): string[] {
  const labels: string[] = [];
  for (const item of missing ?? []) {
    const hit = REQUIRED_STILL_NEEDED.find((row) => row.pattern.test(item.trim()));
    if (hit && !labels.includes(hit.label)) labels.push(hit.label);
  }
  return labels;
}

export function profileStartDone(input: { onboardingRequired: boolean; missingRequired: string[] | null | undefined }): boolean {
  if (input.onboardingRequired) return false;
  return stillNeededLabels(input.missingRequired).length === 0;
}

/** Cards for an empty lead list. There is no LinkedIn connect step in the app, so it is not a card. */
export function gettingStartedCards(input: { profileDone: boolean; toldScout: boolean }): StartCard[] {
  return [
    {
      id: "profile",
      title: "Complete your profile",
      detail: "Add your name, job title and area.",
      href: "/profile",
      action: "Open profile",
      done: input.profileDone,
    },
    {
      id: "scout",
      title: "Tell Scout what you sell",
      detail: `Scout is your ${BRAND_NAME} assistant. Tell it what you sell and it drafts how we find your leads.`,
      href: "/sequences?scout=1",
      action: "Talk to Scout",
      done: input.toldScout,
    },
    {
      id: "leads",
      title: "Your first 10 leads",
      detail: "We'll email you when they're ready.",
      href: "/leads",
      action: "View leads",
      done: false,
    },
  ];
}
