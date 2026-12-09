/**
 * The choices a block's inspector offers, shared by the desktop's `SegmentInspector`
 * and the phone's block toolbar, so both name and order them the same way.
 */
import type { SeventhColour, TriadColour } from '@/engine/chords';
import type { ArpeggioPattern, ChordSegment, SpacingPreset } from '@/types/music';

/** Inversion names by index; root position is named so a button can carry it. */
export const INVERSION_NAMES = ['Root', '1st', '2nd', '3rd', '4th'];

/** Chord tones by index: the stacked thirds, then the added fourth (`FOURTH_TONE`). */
export const TONE_NAMES = ['Root', '3rd', '5th', '7th', '9th', '4th'];
/** The order the tone toggles read in: by pitch, so the 4th sits between 3rd and 5th. */
export const TONE_ORDER = [0, 1, 5, 2, 3, 4];

/** The triad a chord is coloured by — offered at every size above a single tone. */
export const TRIAD_COLOURS: { value: TriadColour; label: string }[] = [
  { value: 'major', label: 'Maj' },
  { value: 'minor', label: 'Min' },
  { value: 'diminished', label: 'Dim' },
  { value: 'augmented', label: 'Aug' },
  { value: 'sus2', label: 'Sus2' },
  { value: 'sus4', label: 'Sus4' },
];

/**
 * The seventh's colour. `undefined` is the key's own, which is what every block that
 * has never been touched here has.
 */
export const SEVENTH_COLOURS: { value: SeventhColour | undefined; label: string }[] = [
  { value: undefined, label: 'Key' },
  { value: 'major', label: 'Maj' },
  { value: 'minor', label: 'Min' },
  { value: 'diminished', label: 'Dim' },
];

/**
 * Alterations a note may be given, by semitones off its degree.
 *
 * A semitone either way, where a formula file may also name a double accidental: an
 * accidental typed by hand is a leading tone or a borrowed flat, and a control wide
 * enough for 𝄪 mostly offers ways to mistype one.
 */
export const ALTERATIONS = [
  { value: -1, label: '♭', name: 'Flatten' },
  { value: 0, label: '♮', name: 'Natural' },
  { value: 1, label: '♯', name: 'Raise' },
];

export const SPACING_PRESETS: { value: SpacingPreset; label: string }[] = [
  { value: 'close', label: 'Close' },
  { value: 'open', label: 'Open' },
  { value: 'drop2', label: 'Drop 2' },
  { value: 'drop3', label: 'Drop 3' },
];

export const ARPEGGIO_PATTERNS: { value: ArpeggioPattern; label: string }[] = [
  { value: 'up', label: 'Up' },
  { value: 'down', label: 'Down' },
  { value: 'upDown', label: 'Up-down' },
  { value: 'asPlayed', label: 'As voiced' },
];

/**
 * Spreads offered for a strum, as fractions of a beat.
 *
 * Stops well short of the shortest writable note. A wider stagger than this is
 * not a strummed chord any more but an arpeggio — which the Arpeggio mode says
 * better, and which notation software would rightly write as separate notes.
 * At 120bpm these run about 8ms to 31ms, the range of an actual strumming hand.
 */
export const STRUM_SPREADS = [1 / 64, 1 / 32, 1 / 16];

/** The denominator a spread is named by: 1/32 of a beat reads as "32". */
export function spreadDenominator(spreadBeats: number): string {
  return String(Math.round(1 / spreadBeats));
}

/**
 * A spread named both ways.
 *
 * Stored in beats so it scales with the tempo, but a strum is easier to judge as
 * a physical gesture, so name both.
 */
export function describeSpread(spreadBeats: number, bpm: number): string {
  return `1/${Math.round(1 / spreadBeats)} beat · ${Math.round((spreadBeats * 60000) / bpm)}ms`;
}

/**
 * The preset button to light, if any.
 *
 * A chord that has been hand-tweaked lights none of them: its offsets no longer
 * describe a preset, and claiming "Close" for a voicing that is plainly spread
 * would be a lie. Only a chord with no offsets at all is genuinely close position.
 */
export function activeSpacing(segment: ChordSegment): SpacingPreset | undefined {
  if (segment.voicing?.spacing) return segment.voicing.spacing;
  return segment.voicing?.offsets?.some(o => o !== 0) ? undefined : 'close';
}
