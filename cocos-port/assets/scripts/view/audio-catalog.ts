import type { SoundName } from './audio';

const range = (start: number, length: number): number[] => Array.from({ length }, (_, i) => start + i);
const reelWeights = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

export const soundVariants: Partial<Record<SoundName, readonly number[]>> = {
  pairHint: range(0, 7),
  eliminate: range(1, 10),
  progressHit: range(0, 5),
  tick: range(1, 10),
  gardenMerge: range(2, 3),
  poke: range(1, 5),
  starPop: range(0, 3),
  reel: reelWeights,
  heart: range(0, 3),
  feverBeat: range(0, 8),
  bonusTick: range(0, 25),
  praise: range(1, 5),
};

export function soundFile(name: SoundName, arg = 0): string {
  if (!Number.isFinite(arg)) arg = 0;
  if (name === 'tick' && arg <= 0) arg = 10;
  if (name === 'reel') arg = arg || 1;
  if (name === 'feverBeat') arg = Math.max(0, Math.floor(arg)) % 8;
  const choices = soundVariants[name];
  if (!choices) return name;
  const closest = choices.reduce((a, b) => Math.abs(arg - a) <= Math.abs(arg - b) ? a : b);
  return name + '-' + String(closest).replace('.', '_');
}
