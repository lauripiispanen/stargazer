// Logic and wording of the simple guided UI (simple/). Pure.
import type { MountState } from '@stargazer/shared/api.ts';
import type { LinkStatus } from '../state/transport.ts';

export type GuideStep = 'starting' | 'location' | 'connect' | 'level' | 'stars' | 'explore';
/** Where the user asked to go; 'auto' follows the telescope's state. */
export type GuideChoice = 'auto' | 'location' | 'stars' | 'explore';

/** Two stars solve the tripod's tilt, which is enough to land objects in the eyepiece. */
export const GUIDE_STARS = 2;

/** The step to show. It follows the mount's real state, so it is right after a restart or a lost connection too. */
export function guideStep(link: LinkStatus, mount: Pick<MountState, 'connection' | 'location' | 'alignment'> | null, choice: GuideChoice): GuideStep {
  if (link !== 'open' || !mount) return 'starting';
  if (!mount.location || choice === 'location') return 'location';
  if (mount.connection !== 'connected') return 'connect';
  if (mount.alignment.quality === 'none') return 'level';
  if (choice === 'explore' || choice === 'stars') return choice;
  return mount.alignment.points.length < GUIDE_STARS ? 'stars' : 'explore';
}

const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** "high in the south-west" for someone standing outside. */
export function whereToLook(p: { az: number; alt: number }): string {
  if (p.alt < 0) return 'below the horizon';
  if (p.alt > 75) return 'almost straight up';
  const height = p.alt > 50 ? 'high' : p.alt > 25 ? 'halfway up' : 'low';
  return `${height} in the ${POINTS[Math.round((((p.az % 360) + 360) % 360) / 45) % 8]}`;
}

/** What to tell the user when connecting failed or the connection dropped. */
export function connectProblem(error: string | undefined): string | null {
  if (!error) return null;
  if (/^Connection lost/i.test(error)) return 'Lost contact with the telescope. Check that it is still on and that this computer is still on its WiFi, then connect again.';
  return 'Could not reach the telescope. Check that it is on and that this computer is on its WiFi, then try again.';
}

/** Three speeds instead of nine rates. */
export const SPEEDS = [
  { label: 'Slow', rate: 5 },
  { label: 'Medium', rate: 6 },
  { label: 'Fast', rate: 7 },
] as const;
