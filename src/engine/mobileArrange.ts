/**
 * The phone's song screen: the arrangement as rows of phrase blocks, in whole bars.
 *
 * Pure, like `mobileEdit`: positions in, positions out. The store writes live in
 * `src/components/mobile/mobileActions.ts`, and the placement rules themselves —
 * what fits where — are `@/engine/phrases`' own, so the phone can never place a
 * block the desktop would refuse.
 */
import { canPlaceClip, clipAt } from '@/engine/phrases';
import { getBarBeats, timeSignatureBeats } from '@/engine/timeline';
import type { RulerBar } from '@/engine/mobileEdit';
import type { Bar, Phrase, PhraseClip, Section, TimeSignature } from '@/types/music';

/** How long a phrase made by tapping an empty stretch of row is, when there is room. */
export const NEW_PHRASE_BARS = 4;

/**
 * The song's bars as the ruler draws them, plus `tailBars` of empty grid past the
 * end in the project's metre, so a phrase can be started after the last one.
 */
export function songRulerBars(bars: Bar[], projectTs: TimeSignature, tailBars: number): RulerBar[] {
  const ruler: RulerBar[] = [];
  let start = 0;
  for (const bar of bars) {
    const beats = getBarBeats(bar, projectTs);
    ruler.push({ start, beats });
    start += beats;
  }
  const tailBeats = timeSignatureBeats(projectTs);
  for (let i = 0; i < tailBars; i++) {
    ruler.push({ start, beats: tailBeats });
    start += tailBeats;
  }
  return ruler;
}

/**
 * How many bars a new phrase started at `bar` on a row may have: up to `wanted`,
 * cut short by the next block on the row, and 0 when the bar is already taken.
 */
export function freeRunAt(
  clips: PhraseClip[],
  phrases: Phrase[],
  trackId: string,
  bar: number,
  wanted = NEW_PHRASE_BARS
): number {
  if (bar < 0 || clipAt(clips, phrases, trackId, bar)) return 0;
  const next = clips
    .filter(c => c.trackId === trackId && c.startBar > bar)
    .reduce((nearest, c) => Math.min(nearest, c.startBar), Infinity);
  return Math.max(0, Math.min(wanted, next - bar));
}

/** Whether more than one block plays this phrase, so an edit to it reaches them all. */
export function isLinked(clips: PhraseClip[], phraseId: string): boolean {
  let count = 0;
  for (const clip of clips) {
    if (clip.phraseId === phraseId && ++count > 1) return true;
  }
  return false;
}

/** Whether a block could move `delta` bars along its row without touching another. */
export function canNudge(clips: PhraseClip[], phrases: Phrase[], clip: PhraseClip, delta: number): boolean {
  return canPlaceClip(clips, phrases, { ...clip, startBar: clip.startBar + delta });
}

// ── Dragging ────────────────────────────────────────────────────────────────────

/** The bar under a beat, held to the ruler: before it is bar 0, past it the last bar. */
export function clampedBarAt(ruler: RulerBar[], beat: number): number {
  if (ruler.length === 0 || beat < 0) return 0;
  const index = ruler.findIndex(bar => beat < bar.start + bar.beats);
  return index < 0 ? ruler.length - 1 : index;
}

/**
 * The bar line nearest a beat, as an index: 0 is the start of the first bar,
 * `ruler.length` the end of the last. What an edge being dragged snaps to.
 */
export function nearestBarLine(ruler: RulerBar[], beat: number): number {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i <= ruler.length; i++) {
    const at = i < ruler.length ? ruler[i].start : ruler.length > 0 ? ruler[ruler.length - 1].start + ruler[ruler.length - 1].beats : 0;
    const distance = Math.abs(beat - at);
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  }
  return best;
}

/** The beats from the start of bar `first` to the end of bar `end - 1`; past the ruler, bars of `fallbackBeats`. */
export function barsToBeats(ruler: RulerBar[], first: number, end: number, fallbackBeats = 4): { start: number; end: number } {
  const lineAt = (index: number) => {
    if (index < ruler.length) return ruler[index].start;
    const last = ruler[ruler.length - 1];
    const rulerEnd = last ? last.start + last.beats : 0;
    return rulerEnd + (index - ruler.length) * fallbackBeats;
  };
  return { start: lineAt(first), end: lineAt(end) };
}

/**
 * Where a block being carried would land: the row under the finger, and the bar that
 * keeps the bar it was grabbed by under the finger.
 *
 * @param grabOffsetBars - How many bars into the block the finger took hold of it.
 * @param row - The row index under the finger, held to the rows there are.
 */
export function moveTarget(
  ruler: RulerBar[],
  beat: number,
  grabOffsetBars: number,
  row: number,
  trackIds: string[]
): { trackId: string; startBar: number } {
  const index = Math.max(0, Math.min(trackIds.length - 1, row));
  return {
    trackId: trackIds[index],
    startBar: Math.max(0, clampedBarAt(ruler, beat) - grabOffsetBars),
  };
}

/** How many bars a block becomes when its right edge is dragged to a beat: to the nearest bar line, never under one. */
export function resizeTarget(ruler: RulerBar[], startBar: number, beat: number): number {
  return Math.max(1, nearestBarLine(ruler, beat) - startBar);
}

/** What part of a section is being dragged. */
export type SectionGrip = 'body' | 'start' | 'end';

/**
 * A section's bars after a drag, as `[first, end)` bar indices on the song ruler.
 *
 * The body carries both edges by whole bars and stays inside the song; an edge snaps
 * to the nearest bar line and never crosses the other one.
 *
 * @param from - The section's bars when it was picked up.
 * @param grabBar - The bar the finger took hold of it at, for the body.
 */
export function sectionDragTarget(
  ruler: RulerBar[],
  grip: SectionGrip,
  from: { first: number; end: number },
  grabBar: number,
  beat: number
): { first: number; end: number } {
  const bars = ruler.length;
  const length = from.end - from.first;
  if (grip === 'body') {
    const first = Math.max(0, Math.min(bars - length, from.first + clampedBarAt(ruler, beat) - grabBar));
    return { first, end: first + length };
  }
  const line = nearestBarLine(ruler, beat);
  if (grip === 'start') return { first: Math.max(0, Math.min(from.end - 1, line)), end: from.end };
  return { first: from.first, end: Math.min(bars, Math.max(from.first + 1, line)) };
}

/** A section's beats read as whole bars: the bar it starts in, through the bar line nearest its end. */
export function sectionBars(ruler: RulerBar[], startBeat: number, endBeat: number): { first: number; end: number } {
  const first = clampedBarAt(ruler, startBeat);
  return { first, end: Math.max(first + 1, nearestBarLine(ruler, endBeat)) };
}

/**
 * The stretch a new section started at a bar would cover: up to `wanted` bars, cut
 * short where the next section begins. Null when a section already covers the bar or
 * the bar is not in the song.
 */
export function freeSectionSpan(
  sections: Section[],
  ruler: RulerBar[],
  bar: number,
  wanted = NEW_PHRASE_BARS
): { start: number; end: number } | null {
  const at = ruler[bar];
  if (!at) return null;
  if (sections.some(s => s.startBeat <= at.start && s.endBeat > at.start)) return null;
  const next = sections.filter(s => s.startBeat > at.start).reduce((nearest, s) => Math.min(nearest, s.startBeat), Infinity);
  const span = barsToBeats(ruler, bar, Math.min(ruler.length, bar + wanted));
  const end = Math.min(span.end, next);
  return end > at.start ? { start: at.start, end } : null;
}
