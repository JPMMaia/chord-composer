import { describe, it, expect } from 'vitest';
import {
  barsNeededFor,
  chordRow,
  degreeFill,
  degreePitch,
  melodyRow,
  melodyRowPitches,
  noteAtTap,
  padCount,
  placedSegments,
  rowEnd,
  startingFrom,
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

describe('reading a phrase as two rows', () => {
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

  it('splits chords from melody by what a block is', () => {
    expect(chordRow(placed).map(p => p.segment.id)).toEqual(['I', 'V']);
    expect(melodyRow(placed).map(p => p.segment.id)).toEqual(['e', 'g', 'c']);
  });

  it('ends each row where its last block ends', () => {
    expect(rowEnd(chordRow(placed))).toBe(8);
    expect(rowEnd(melodyRow(placed))).toBe(8);
    expect(rowEnd([])).toBe(0);
  });

  it('finds what an insert at a beat would push along', () => {
    expect(startingFrom(chordRow(placed), 4).map(p => p.segment.id)).toEqual(['V']);
    expect(startingFrom(chordRow(placed), 0, 'I').map(p => p.segment.id)).toEqual(['V']);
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

describe('the melody row', () => {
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
    const notes = melodyRow(
      placedSegments(phraseWith([[note('e', 0, 64), note('g', 1, 67)]]), FOUR_FOUR)
    );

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

describe('chord colours', () => {
  it('colours by function and differs between the three', () => {
    expect(degreeFill(0)).toBe(degreeFill(5));
    expect(degreeFill(1)).toBe(degreeFill(3));
    expect(degreeFill(4)).toBe(degreeFill(6));
    expect(new Set([degreeFill(0), degreeFill(1), degreeFill(4)]).size).toBe(3);
  });
});
