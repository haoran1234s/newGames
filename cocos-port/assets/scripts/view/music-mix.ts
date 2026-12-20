import type { ClawGame } from '../core/game-core';

/** 同一循环的铺底、主旋律、节奏；切场只调推子，保留拍点。 */
export type MusicMix = readonly [number, number, number];
export const MIX = {
  home:   [.62, .54, .12],
  garden: [.48, .27, 0],
  ready:  [.39, .21, .06],
  play:   [.59, .34, .17],
  chain:  [.62, .42, .46],
  fever:  [.66, .40, 1],
  urgent: [.43, .09, .57],
  quiet:  [.21, .06, 0],
  end:    [0, 0, 0],
} as const;

export function musicMix(g: ClawGame): MusicMix {
  if (g.scene === 'win' || g.scene === 'fail') return MIX.end;
  if (g.scene === 'garden') return MIX.garden;
  if (g.scene === 'prep') return MIX.ready;
  if (g.scene !== 'play') return MIX.home;
  if (g.clearT > 0) return MIX.end;
  if (g.paused || g.crisisT > 0) return MIX.quiet;
  if (g.intro) return MIX.ready;
  if (g.feverT > 0) return MIX.fever;
  if (g.isHookLimited ? g.hooksLeft <= 2 : g.timeLeft <= 7) return MIX.urgent;
  return g.combo >= 2 || g.catchStreak >= 3 ? MIX.chain : MIX.play;
}
