const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type ScoutLimits = {
  perHour: number;
  perDay: number;
  maxChars: number;
  maxHistory: number;
};

export function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.floor(parsed);
}

/** Defaults: 30 messages an hour, 150 a day, 4k characters, 20 turns of history. */
export function scoutLimits(env: Record<string, string | undefined> = process.env): ScoutLimits {
  return {
    perHour: positiveInt(env.SCOUT_RATE_PER_HOUR, 30),
    perDay: positiveInt(env.SCOUT_RATE_PER_DAY, 150),
    maxChars: positiveInt(env.SCOUT_MAX_MESSAGE_CHARS, 4000),
    maxHistory: positiveInt(env.SCOUT_MAX_HISTORY, 20),
  };
}

export function messageTooLong(text: string, maxChars: number): boolean {
  return text.length > maxChars;
}

export type ScoutMessage = { role: "user" | "assistant"; content: string };

/** Drop the oldest turns. The newest message is always kept. */
export function trimHistory(messages: ScoutMessage[], maxHistory: number): ScoutMessage[] {
  if (messages.length <= maxHistory) return messages;
  return messages.slice(messages.length - maxHistory);
}

export type LimitResult = { ok: true } | { ok: false; scope: "hour" | "day" };

/**
 * In-memory, per process. A Netlify isolate does not share this map with
 * the others, so the cap is best-effort until a shared store exists.
 */
export class ScoutLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limits: Pick<ScoutLimits, "perHour" | "perDay">,
    private readonly now: () => number = () => Date.now(),
  ) {}

  take(userId: string): LimitResult {
    const at = this.now();
    const recent = (this.hits.get(userId) ?? []).filter((stamp) => at - stamp < DAY_MS);
    const inHour = recent.filter((stamp) => at - stamp < HOUR_MS).length;
    if (inHour >= this.limits.perHour) {
      this.hits.set(userId, recent);
      return { ok: false, scope: "hour" };
    }
    if (recent.length >= this.limits.perDay) {
      this.hits.set(userId, recent);
      return { ok: false, scope: "day" };
    }
    recent.push(at);
    this.hits.set(userId, recent);
    return { ok: true };
  }
}

const shared = new Map<string, ScoutLimiter>();

export function sharedLimiter(limits: ScoutLimits = scoutLimits()): ScoutLimiter {
  const key = `${limits.perHour}:${limits.perDay}`;
  let limiter = shared.get(key);
  if (!limiter) {
    limiter = new ScoutLimiter(limits);
    shared.set(key, limiter);
  }
  return limiter;
}
