export const BUILD_STATUS = "Building your draft lead pipeline";

/** Generic names only. Real tool labels are used when they are already client-safe. */
export const BUILD_LANES: { title: string; steps: string[] }[] = [
  { title: "Buying moments", steps: ["A reason to buy now", "A recent change", "A sign they are looking"] },
  { title: "Get to know them", steps: ["Check the company", "Find the right person", "See what they have been doing"] },
  { title: "Good fit", steps: ["Check they match who you sell to", "Keep the ones that fit"] },
  { title: "Reach out", steps: ["Draft an email", "Draft a LinkedIn message", "Follow up"] },
];

export type ShownLane = { title: string; steps: string[]; revealed: number };

const HOLD_FRAMES = 2;

function revealFrames(): { lane: number; cards: number }[] {
  const frames: { lane: number; cards: number }[] = [];
  const cards = BUILD_LANES.map(() => 0);
  BUILD_LANES.forEach((lane, index) => {
    frames.push({ lane: index, cards: cards[index] });
    for (let step = 0; step < lane.steps.length; step += 1) {
      cards[index] += 1;
      frames.push({ lane: index, cards: cards[index] });
    }
  });
  return frames;
}

const FRAMES = revealFrames();

export function buildProgress(input: { tick: number; reducedMotion: boolean }): {
  status: string;
  lanes: ShownLane[];
  progress: number;
} {
  if (input.reducedMotion) {
    return {
      status: BUILD_STATUS,
      progress: 1,
      lanes: BUILD_LANES.map((lane) => ({ title: lane.title, steps: lane.steps, revealed: lane.steps.length })),
    };
  }
  const cycle = FRAMES.length + HOLD_FRAMES;
  const pos = ((input.tick % cycle) + cycle) % cycle;
  const frame = FRAMES[Math.min(pos, FRAMES.length - 1)];
  const lanes = BUILD_LANES.slice(0, frame.lane + 1).map((lane, index) => ({
    title: lane.title,
    steps: lane.steps,
    revealed: index < frame.lane ? lane.steps.length : frame.cards,
  }));
  const shown = lanes.reduce((sum, lane) => sum + lane.revealed, 0);
  const total = BUILD_LANES.reduce((sum, lane) => sum + lane.steps.length, 0);
  return { status: BUILD_STATUS, lanes, progress: total === 0 ? 0 : shown / total };
}

