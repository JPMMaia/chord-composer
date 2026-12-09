import { describe, it, expect } from 'vitest';
import {
  barSpanBeats,
  barsNeededFor,
  beatsToBarSpan,
  blockPitches,
  blockRootPitch,
  degreePitch,
  laneCountOf,
  laneRow,
  melodyRowPitches,
  nextLoopBars,
  noteAtTap,
  noteToStack,
  padCount,
  placedSegments,
  rowEnd,
  rulerBarAt,
} from '@/engine/mobileEdit';
import { createPhrase, PHRASE_TRACK_KEY } from '@/engine/phrases';
import type { ChordSegment, Phrase, Scale } from '@/types/music';

const C_MAJOR: Scale = { root: 'C', type: 'major' };
const A_MINOR: Scale = { root: 'A', type: 'naturalMinor' };
const FOUR_FOUR = { beatsPerMeasure: 4, beatUnit: 4 };

function chord(id: string, startBeat: number, duration = 4): ChordSegment {
  return { id, startBeat, duration, kind: 'chord', root: 'C', quality: 'major', lane: 0 };
}

function note(id: string, startBeat: number, pitch: number, duration = 1): ChordSegment {
  return { id, startBeat, duration, kind: 'note', pitch, lane: 1 };
}

/** A phrase holding the given blocks, filed by bar index. */
function phraseWith(byBar: ChordSegment[][]): Phrase {
  const phrase = createPhrase('Test', byBar.length);
  phrase.bars = phrase.bars.map((bar, index) => ({
    ...bar,
    content: { [PHRASE_TRACK_KEY]: { chords: byBar[index], notes: [] } },
  }));
  return phrase;
}

describe('reading a phrase in lanes', () => {
  const phrase = phraseWith([
    [chord('I', 0), note('e', 0, 64), note('g', 1, 67)],
    [chord('V', 0), note('c', 2, 72, 2)],
  ]);
  const placed = placedSegments(phrase, FOUR_FOUR);

  it('puts every block at its beat from the phrase start', () => {
    expect(placed.map(p => [p.segment.id, p.start])).toEqual([
      ['I', 0],
      ['e', 0],
      ['g', 1],
      ['V', 4],
      ['c', 6],
    ]);
  });

  it('splits blocks by the lane they sit in, whatever they are', () => {
    expect(laneRow(placed, 0).map(p => p.segment.id)).toEqual(['I', 'V']);
    expect(laneRow(placed, 1).map(p => p.segment.id)).toEqual(['e', 'g', 'c']);
    expect(laneRow(placed, 2)).toEqual([]);
  });

  it('reads a block with no lane as lane 0', () => {
    const loose = placedSegments(phraseWith([[{ ...note('x', 0, 60), lane: undefined }]]), FOUR_FOUR);
    expect(laneRow(loose, 0).map(p => p.segment.id)).toEqual(['x']);
  });

  it('offers as many lanes as the instrument shows, and never fewer than are used', () => {
    expect(laneCountOf(placed, 1)).toBe(2);
    expect(laneCountOf(placed, 3)).toBe(3);
    expect(laneCountOf([], 0)).toBe(1);
  });

  it('ends each lane where its last block ends', () => {
    expect(rowEnd(laneRow(placed, 0))).toBe(8);
    expect(rowEnd(laneRow(placed, 1))).toBe(8);
    expect(rowEnd([])).toBe(0);
  });
});

describe('growing a phrase', () => {
  const phrase = phraseWith([[], []]);

  it('needs nothing for a block that fits', () => {
    expect(barsNeededFor(phrase, FOUR_FOUR, 8)).toBeNull();
  });

  it('adds whole bars for a block that runs past the end', () => {
    expect(barsNeededFor(phrase, FOUR_FOUR, 8.5)).toBe(3);
    expect(barsNeededFor(phrase, FOUR_FOUR, 16)).toBe(4);
  });
});

describe('degree pads', () => {
  it('has one pad per degree and the tonic again on top', () => {
    expect(padCount(C_MAJOR)).toBe(8);
    expect(padCount({ root: 'C', type: 'pentatonicMajor' })).toBe(6);
  });

  it('spells C major from middle C', () => {
    const pitches = Array.from({ length: 8 }, (_, d) => degreePitch(C_MAJOR, d, 4));
    expect(pitches).toEqual([60, 62, 64, 65, 67, 69, 71, 72]);
  });

  it('rises from the tonic without dipping at the octave line', () => {
    // A minor from A3: the C is the one above the A, not below it.
    const pitches = Array.from({ length: 8 }, (_, d) => degreePitch(A_MINOR, d, 3));
    expect(pitches).toEqual([57, 59, 60, 62, 64, 65, 67, 69]);
  });
});

describe('the roll', () => {
  it('spans the pads in scale steps, highest first', () => {
    expect(melodyRowPitches(C_MAJOR, [], 4)).toEqual([72, 71, 69, 67, 65, 64, 62, 60]);
  });

  it('reaches out to notes outside the pads, and keeps a row for an out-of-key one', () => {
    const rows = melodyRowPitches(C_MAJOR, [55, 61], 4);
    expect(rows[rows.length - 1]).toBe(55);
    expect(rows).toContain(61);
    expect(rows).not.toContain(63);
  });

  it('picks the nearest note under a fingertip', () => {
    const rows = melodyRowPitches(C_MAJOR, [], 4);
    const rowOf = (pitch: number) => rows.indexOf(pitch);
    const notes = placedSegments(phraseWith([[note('e', 0, 64), note('g', 1, 67)]]), FOUR_FOUR);

    // E4 sits on row 5; a tap a row and a half below it still finds it.
    expect(noteAtTap(notes, rowOf, 0.5, 7, 2)?.segment.id).toBe('e');
    // Too far away.
    expect(noteAtTap(notes, rowOf, 0.5, 0, 2)).toBeNull();
    // Over the second note's column, nearest is G.
    expect(noteAtTap(notes, rowOf, 1.5, 4, 3)?.segment.id).toBe('g');
    // Past both notes.
    expect(noteAtTap(notes, rowOf, 3, 5, 3)).toBeNull();
  });
});

describe('harmonised notes', () => {
  it('turns a note into a one-tone stack at the same pitch', () => {
    const stack = noteToStack(note('e', 0, 64), C_MAJOR)!;
    expect(stack).toMatchObject({ id: 'e', kind: 'chord', root: 'E', octave: 4, tones: [0], lane: 1 });
    expect(stack.pitch).toBeUndefined();
    expect(blockPitches(stack, C_MAJOR)).toEqual([64]);
    expect(blockRootPitch(stack, C_MAJOR)).toBe(64);
  });

  it('keeps a high or low note in its own register', () => {
    expect(blockPitches(noteToStack(note('b', 0, 47), C_MAJOR)!, C_MAJOR)).toEqual([47]);
    expect(blockPitches(noteToStack(note('a', 0, 81), C_MAJOR)!, C_MAJOR)).toEqual([81]);
  });

  it('has no stack for a note outside the key', () => {
    expect(noteToStack(note('x', 0, 61), C_MAJOR)).toBeNull();
  });

  it('sounds the stacked tones in thirds of the key', () => {
    const stack = { ...noteToStack(note('e', 0, 64), C_MAJOR)!, tones: [0, 1, 2] };
    expect(blockPitches(stack, C_MAJOR)).toEqual([64, 67, 71]);
  });

  it('keeps a stacked note in its lane, and is picked by any of its tones', () => {
    const stack = { ...noteToStack(note('e', 0, 64), C_MAJOR)!, tones: [0, 1], startBeat: 0 };
    const placed = placedSegments(phraseWith([[chord('I', 0), stack]]), FOUR_FOUR);
    expect(laneRow(placed, 1).map(p => p.segment.id)).toEqual(['e']);

    const rows = melodyRowPitches(C_MAJOR, [], 4);
    const rowOf = (pitch: number) => rows.indexOf(pitch);
    const pitchesOf = (s: ChordSegment) => blockPitches(s, C_MAJOR);
    // G4 sits on row 3; the stack's root E4 is two rows below, out of a one-row reach.
    expect(noteAtTap(laneRow(placed, 1), rowOf, 0.5, 3.5, 1, pitchesOf)?.segment.id).toBe('e');
  });
});

describe('repeating bars from the ruler', () => {
  // A 4/4 bar, a 3/4 bar, then two more 4/4 bars.
  const bars = [
    { start: 0, beats: 4 },
    { start: 4, beats: 3 },
    { start: 7, beats: 4 },
    { start: 11, beats: 4 },
  ];

  it('repeats the bar a first tap lands on', () => {
    expect(nextLoopBars(null, 2)).toEqual({ first: 2, last: 2 });
  });

  it('stretches the repeat out to a tap on either side of it', () => {
    expect(nextLoopBars({ first: 1, last: 1 }, 3)).toEqual({ first: 1, last: 3 });
    expect(nextLoopBars({ first: 2, last: 3 }, 0)).toEqual({ first: 0, last: 3 });
  });

  it('clears the repeat on a tap inside it', () => {
    expect(nextLoopBars({ first: 1, last: 3 }, 2)).toBeNull();
    expect(nextLoopBars({ first: 1, last: 1 }, 1)).toBeNull();
  });

  it('finds the bar under a beat, a bar line belonging to the bar it opens', () => {
    expect(rulerBarAt(bars, 0)).toBe(0);
    expect(rulerBarAt(bars, 4)).toBe(1);
    expect(rulerBarAt(bars, 6.9)).toBe(1);
    expect(rulerBarAt(bars, 15)).toBe(-1);
  });

  it('turns bars into beats and back, through a change of metre', () => {
    const beats = barSpanBeats(bars, { first: 1, last: 2 });
    expect(beats).toEqual({ start: 4, end: 11 });
    expect(beatsToBarSpan(bars, beats!.start, beats!.end)).toEqual({ first: 1, last: 2 });
  });

  it('reads a range drawn off the bar lines as every bar it touches', () => {
    expect(beatsToBarSpan(bars, 5, 8)).toEqual({ first: 1, last: 2 });
    expect(beatsToBarSpan(bars, 3, 3)).toBeNull();
    expect(barSpanBeats(bars, { first: 2, last: 9 })).toBeNull();
  });
});
