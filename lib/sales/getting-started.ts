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

/** Cards in checklist order. A finished step is marked done and then left off the open list. */
export function gettingStartedCards(input: { profileDone: boolean; toldScout: boolean; hasLeads?: boolean }): StartCard[] {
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
      href: "/lead-pipelines?scout=1",
      action: "Start a new lead pipeline",
      done: input.toldScout,
    },
    {
      id: "leads",
      title: "Your first 10 leads",
      detail: "We'll email you when they're ready.",
      href: "/leads",
      action: "View leads",
      done: input.hasLeads === true,
    },
  ];
}

/** Open steps only, in the same order. An empty list means Get started is finished. */
export function openGettingStartedCards(input: { profileDone: boolean; toldScout: boolean; hasLeads?: boolean }): StartCard[] {
  return gettingStartedCards(input).filter((card) => !card.done);
}
