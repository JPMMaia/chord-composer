/**
 * The phone editor's view of a phrase: one piano roll, its blocks in lanes.
 *
 * The desktop editor shows a phrase as stacked sub-lanes of blocks, any of which may
 * be a chord or a single note. The phone draws every lane on the same roll, one bar
 * per sounding pitch, and writes into one lane at a time: lanes are what let two
 * lines overlap, since blocks may not overlap within a lane. A chord is a note with
 * tones stacked on it, edited where it stands, so the phone needs no chord row; a
 * phrase written with an older phone build (chords in lane 0, melody in lane 1)
 * reads as two lanes.
 *
 * Everything in this module is pure: positions in, positions out. The store writes
 * live in `src/components/mobile/mobileActions.ts`.
 */
import { getScalePitches, octaveForDegree, segmentScale } from '@/engine/scales';
import { diatonicChordAt, midiToOctave, segmentChordTones, SEMITONE_TO_NOTE } from '@/engine/chords';
import { resolveSegmentChord } from '@/engine/chordOperations';
import { nameSegment } from '@/engine/palette';
import { voicedPitches } from '@/engine/voicing';
import { PHRASE_TRACK_KEY } from '@/engine/phrases';
import { barChords, getBarStartBeat, getTotalBeats, laneOf, withStartBeats } from '@/engine/timeline';
import type { ChordSegment, Phrase, Scale, TimeSignature } from '@/types/music';

/** Velocity the degree pads write at. */
export const MELODY_VELOCITY = 80;

/** Note lengths the step button cycles through, in beats. */
export const STEP_LENGTHS = [0.5, 1, 2, 4] as const;

/** A block and where it starts, in beats from the phrase's own bar 0. */
export interface PlacedSegment {
  segment: ChordSegment;
  start: number;
}

/** Every block in a phrase, with its absolute start, in time order. */
export function placedSegments(phrase: Phrase, projectTs: TimeSignature): PlacedSegment[] {
  return phrase.bars
    .flatMap((bar, index) => {
      const offset = getBarStartBeat(phrase.bars, index, projectTs);
      return withStartBeats(barChords(bar, PHRASE_TRACK_KEY)).map(segment => ({
        segment,
        start: offset + (segment.startBeat ?? 0),
      }));
    })
    .sort((a, b) => a.start - b.start || laneOf(a.segment) - laneOf(b.segment));
}

/**
 * A single note turned into a one-tone, degree-based block at the same pitch, so
 * tones can be stacked on it and octaves doubled.
 *
 * Not `convertSegmentKind`: that reads the register from `segment.octave`, which a
 * note block does not carry, and would drop the note into octave 4. A chord's
 * `octave` is its root's own register, so the pitch's octave is the one to keep.
 *
 * @returns The block, or null for a pitch outside the scale — there is no degree to
 *   stack thirds from — or for a block that is not a pitched note.
 */
export function noteToStack(segment: ChordSegment, scale: Scale): ChordSegment | null {
  if (segment.kind !== 'note' || segment.pitch === undefined) return null;
  const pitchClass = ((segment.pitch % 12) + 12) % 12;
  const degree = getScalePitches(scale.root, scale.type).indexOf(pitchClass);
  if (degree === -1) return null;
  const triad = diatonicChordAt(scale, degree, 3);
  if (!triad) return null;

  const stack: ChordSegment = {
    ...segment,
    kind: 'chord',
    pitch: undefined,
    alter: undefined,
    root: SEMITONE_TO_NOTE[pitchClass],
    quality: triad.quality,
    qualityPinned: undefined,
    romanNumeral: triad.romanNumeral,
    octave: midiToOctave(segment.pitch),
    tones: [0],
    inversion: undefined,
    scale,
  };
  return { ...stack, ...nameSegment(stack, scale) };
}

/**
 * The MIDI pitches a block sounds, lowest first: a note's own, or a chord's voiced
 * stack with its doublings — the same arithmetic playback runs.
 */
export function blockPitches(segment: ChordSegment, fallbackScale: Scale): number[] {
  if (segment.kind === 'note') return segment.pitch === undefined ? [] : [segment.pitch];
  const scale = segmentScale(segment, fallbackScale);
  const { rootSemitone } = resolveSegmentChord(segment, scale);
  const baseMidi = ((segment.octave ?? 4) + 1) * 12 + rootSemitone;
  const pitches = voicedPitches(segmentChordTones(segment, scale), segment.inversion ?? 0, baseMidi, segment.voicing);
  return [...new Set(pitches)].sort((a, b) => a - b);
}

/**
 * The pitch a melody block hangs from — a note's own, or a stack's root — which is
 * what the pads show as current and re-pitch.
 */
export function blockRootPitch(segment: ChordSegment, fallbackScale: Scale): number {
  if (segment.kind === 'note') return segment.pitch ?? 60;
  const { rootSemitone } = resolveSegmentChord(segment, segmentScale(segment, fallbackScale));
  return ((segment.octave ?? 4) + 1) * 12 + rootSemitone;
}

/** The blocks of one lane, in time order. */
export function laneRow(placed: PlacedSegment[], lane: number): PlacedSegment[] {
  return placed.filter(p => laneOf(p.segment) === lane);
}

/**
 * How many lanes the lane switcher offers: as many as the instrument shows, and
 * never fewer than the phrase uses.
 */
export function laneCountOf(placed: PlacedSegment[], trackLanes: number): number {
  return placed.reduce((count, p) => Math.max(count, laneOf(p.segment) + 1), Math.max(1, trackLanes));
}

/** Where a row ends, in beats: the latest end of anything in it, or 0 when empty. */
export function rowEnd(row: PlacedSegment[]): number {
  return row.reduce((end, p) => Math.max(end, p.start + p.segment.duration), 0);
}

/**
 * How many bars the phrase must have for a block ending at `endBeat` to fit, or null
 * when it already has them.
 */
export function barsNeededFor(phrase: Phrase, projectTs: TimeSignature, endBeat: number): number | null {
  const total = getTotalBeats(phrase.bars, projectTs);
  if (endBeat <= total + 1e-9) return null;
  const perBar = projectTs.beatsPerMeasure * (4 / projectTs.beatUnit);
  return phrase.bars.length + Math.ceil((endBeat - total - 1e-9) / perBar);
}

/** How many degree pads a scale gets: each degree once, plus the tonic an octave up. */
export function padCount(scale: Scale): number {
  return getScalePitches(scale.root, scale.type).length + 1;
}

/**
 * The MIDI pitch of a scale degree, counted from 0 at the tonic.
 *
 * `octave` is the *tonic's* register, the same convention the palette uses: degrees
 * above it rise from there, and a degree past the end of the scale is that degree an
 * octave up — so on a seven-note scale degree 7 is the tonic again, one octave higher.
 */
export function degreePitch(scale: Scale, degree: number, octave: number): number {
  const pitches = getScalePitches(scale.root, scale.type);
  const n = pitches.length;
  const wraps = Math.floor(degree / n);
  const pitchClass = pitches[((degree % n) + n) % n];
  const register = octaveForDegree(scale, pitchClass, octave + wraps);
  return (register + 1) * 12 + pitchClass;
}

/**
 * The pitches the roll draws as its rows, highest first.
 *
 * Every pitch of the scale between the lowest and highest of the notes *and* the pads'
 * current range, so the row never jumps when a note is added within the pads' reach,
 * and a note written in another octave or outside the scale still has a row to sit on.
 */
export function melodyRowPitches(scale: Scale, notePitches: number[], padOctave: number): number[] {
  const padLow = degreePitch(scale, 0, padOctave);
  const padHigh = degreePitch(scale, padCount(scale) - 1, padOctave);
  const low = Math.min(padLow, ...notePitches);
  const high = Math.max(padHigh, ...notePitches);
  const inScale = new Set(getScalePitches(scale.root, scale.type));
  const extra = new Set(notePitches);

  const rows: number[] = [];
  for (let pitch = high; pitch >= low; pitch--) {
    if (inScale.has(((pitch % 12) + 12) % 12) || extra.has(pitch)) rows.push(pitch);
  }
  return rows;
}

/**
 * Which block a tap on the roll means, or null for none.
 *
 * A note is drawn as a thin bar, far thinner than a fingertip, so the tap picks the
 * nearest note *under the finger's column* within a finger's reach vertically, rather
 * than requiring the bar itself to be hit. A harmonised note is hit on any of its
 * pitches.
 *
 * @param pitchesOf - The pitches a block draws, one bar each.
 * @param beat - Where the tap landed, in beats.
 * @param rowIndexAt - The (fractional) row the tap landed on, 0 at the top.
 * @param reachRows - How many rows away a note may still be picked.
 */
export function noteAtTap(
  notes: PlacedSegment[],
  rowOf: (pitch: number) => number,
  beat: number,
  rowIndexAt: number,
  reachRows: number,
  pitchesOf: (segment: ChordSegment) => number[] = s => [s.pitch ?? 60]
): PlacedSegment | null {
  let best: PlacedSegment | null = null;
  let bestDistance = Infinity;
  for (const note of notes) {
    if (beat < note.start || beat > note.start + note.segment.duration) continue;
    const distance = Math.min(...pitchesOf(note.segment).map(p => Math.abs(rowOf(p) + 0.5 - rowIndexAt)));
    if (distance <= reachRows && distance < bestDistance) {
      best = note;
      bestDistance = distance;
    }
  }
  return best;
}

/** One bar as the phone's rulers draw it: where it starts and how long it is, in beats. */
export interface RulerBar {
  start: number;
  beats: number;
}

/** A run of whole bars, by index, both ends included. */
export interface BarSpan {
  first: number;
  last: number;
}

/**
 * Where a tap on a ruler leaves the repeat.
 *
 * Built for a finger rather than a drag, which would fight the roll's native scroll:
 * a first tap repeats the bar it landed on, a tap outside the range stretches the
 * range out to it, and a tap inside clears it. Two taps make any range, and one more
 * takes it away.
 */
export function nextLoopBars(current: BarSpan | null, tapped: number): BarSpan | null {
  if (!current) return { first: tapped, last: tapped };
  if (tapped >= current.first && tapped <= current.last) return null;
  return { first: Math.min(current.first, tapped), last: Math.max(current.last, tapped) };
}

/** The bar a beat falls in — the one it opens when it sits on a bar line — or -1 past the end. */
export function rulerBarAt(bars: RulerBar[], beat: number): number {
  return bars.findIndex(bar => beat >= bar.start && beat < bar.start + bar.beats);
}

/** A run of bars as the beats it covers, end exclusive. */
export function barSpanBeats(bars: RulerBar[], span: BarSpan): { start: number; end: number } | null {
  const first = bars[span.first];
  const last = bars[span.last];
  if (!first || !last) return null;
  return { start: first.start, end: last.start + last.beats };
}

/**
 * The bars a beat range touches, or null when it touches none.
 *
 * The end is read just inside the range, so one that stops on a bar line does not
 * claim the bar it stops at.
 */
export function beatsToBarSpan(bars: RulerBar[], start: number, end: number): BarSpan | null {
  if (bars.length === 0 || end <= start) return null;
  const first = rulerBarAt(bars, start);
  if (first < 0) return null;
  const lastFound = rulerBarAt(bars, end - 1e-6);
  return { first, last: lastFound < 0 ? bars.length - 1 : lastFound };
}
