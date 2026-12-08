/**
 * The phone editor's view of a phrase: one row of chords, one row of melody.
 *
 * The desktop editor shows a phrase as stacked sub-lanes of blocks, any of which may
 * be a chord or a single note. The phone has room for neither the lanes nor the
 * freedom, so it reads the same data as two rows — chords and melody — split by what
 * each block *is* rather than by which lane it sits in. A phrase written on the phone
 * keeps chords in lane 0 and melody in lane 1, so it opens on the desktop as the two
 * lanes it looks like; a phrase written on the desktop still reads sensibly here.
 *
 * Everything in this module is pure: positions in, positions out. The store writes
 * live in `src/components/mobile/mobileActions.ts`.
 */
import { getScalePitches, octaveForDegree } from '@/engine/scales';
import { PHRASE_TRACK_KEY } from '@/engine/phrases';
import { barChords, getBarBeats, getBarStartBeat, getTotalBeats, withStartBeats } from '@/engine/timeline';
import type { ChordSegment, Phrase, Scale, TimeSignature } from '@/types/music';

/** The sub-lane chords are written to. */
export const CHORD_LANE = 0;
/** The sub-lane melody notes are written to. */
export const MELODY_LANE = 1;

/** Velocity the degree pads write at: above the palette's 50, so a tune sits over its chords. */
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
    .sort((a, b) => a.start - b.start || (a.segment.lane ?? 0) - (b.segment.lane ?? 0));
}

/** Whether a block belongs on the melody row. */
export function isMelodyBlock(segment: ChordSegment): boolean {
  return segment.kind === 'note';
}

/** The chord row: every block that is not a single note. */
export function chordRow(placed: PlacedSegment[]): PlacedSegment[] {
  return placed.filter(p => !isMelodyBlock(p.segment));
}

/** The melody row: every single-note block. */
export function melodyRow(placed: PlacedSegment[]): PlacedSegment[] {
  return placed.filter(p => isMelodyBlock(p.segment));
}

/** Where a row ends, in beats: the latest end of anything in it, or 0 when empty. */
export function rowEnd(row: PlacedSegment[]): number {
  return row.reduce((end, p) => Math.max(end, p.start + p.segment.duration), 0);
}

/** The blocks of a row that start at or after a beat — what an insert or delete shifts. */
export function startingFrom(row: PlacedSegment[], beat: number, exceptId?: string): PlacedSegment[] {
  return row.filter(p => p.start >= beat - 1e-9 && p.segment.id !== exceptId);
}

/**
 * How many beats the bar holding a beat has, so an appended chord fills one bar.
 *
 * Past the last bar it is the bar the phrase would grow next, which takes the
 * project's own metre — the same rule `setPhraseLength` follows.
 */
export function barBeatsAt(phrase: Phrase, projectTs: TimeSignature, beat: number): number {
  for (let i = 0; i < phrase.bars.length; i++) {
    const start = getBarStartBeat(phrase.bars, i, projectTs);
    const beats = getBarBeats(phrase.bars[i], projectTs);
    if (beat < start + beats) return beats;
  }
  return projectTs.beatsPerMeasure * (4 / projectTs.beatUnit);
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

/**
 * A chord's colour on the phone, by the job its degree does in a seven-note key.
 *
 * Tonic family (1, 3, 6) blue, subdominant (2, 4) teal, dominant (5, 7) orange — the
 * three colours differ in lightness as well as hue, and white text reads on each.
 * Other scales take the same colour by position.
 */
const FUNCTION_FILLS = ['#2563eb', '#0f766e', '#2563eb', '#0f766e', '#c2410c', '#2563eb', '#c2410c'];

export function degreeFill(degree: number): string {
  return FUNCTION_FILLS[((degree % FUNCTION_FILLS.length) + FUNCTION_FILLS.length) % FUNCTION_FILLS.length];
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
 * The pitches the melody row draws as its rows, highest first.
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
 * Which note a tap on the melody row means, or null for none.
 *
 * A note is drawn as a thin bar, far thinner than a fingertip, so the tap picks the
 * nearest note *under the finger's column* within a finger's reach vertically, rather
 * than requiring the bar itself to be hit.
 *
 * @param beat - Where the tap landed, in beats.
 * @param rowIndexAt - The (fractional) row the tap landed on, 0 at the top.
 * @param reachRows - How many rows away a note may still be picked.
 */
export function noteAtTap(
  notes: PlacedSegment[],
  rowOf: (pitch: number) => number,
  beat: number,
  rowIndexAt: number,
  reachRows: number
): PlacedSegment | null {
  let best: PlacedSegment | null = null;
  let bestDistance = Infinity;
  for (const note of notes) {
    if (beat < note.start || beat > note.start + note.segment.duration) continue;
    const distance = Math.abs(rowOf(note.segment.pitch ?? 60) + 0.5 - rowIndexAt);
    if (distance <= reachRows && distance < bestDistance) {
      best = note;
      bestDistance = distance;
    }
  }
  return best;
}
