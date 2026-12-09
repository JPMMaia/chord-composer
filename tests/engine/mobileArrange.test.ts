import { describe, it, expect } from 'vitest';
import {
  barsToBeats,
  canNudge,
  clampedBarAt,
  freeRunAt,
  freeSectionSpan,
  isLinked,
  moveTarget,
  nearestBarLine,
  resizeTarget,
  sectionBars,
  sectionDragTarget,
  songRulerBars,
} from '@/engine/mobileArrange';
import { createPhrase } from '@/engine/phrases';
import type { Bar, PhraseClip, Section } from '@/types/music';

const FOUR_FOUR = { beatsPerMeasure: 4, beatUnit: 4 };

const verse = { ...createPhrase('Verse', 4), id: 'verse' };
const fill = { ...createPhrase('Fill', 1), id: 'fill' };
const phrases = [verse, fill];

function clip(id: string, phraseId: string, startBar: number, trackId = 'piano'): PhraseClip {
  return { id, phraseId, trackId, startBar };
}

describe('room for a new phrase', () => {
  const clips = [clip('a', 'verse', 0), clip('b', 'fill', 6)];

  it('is none on a bar a block already covers', () => {
    expect(freeRunAt(clips, phrases, 'piano', 0)).toBe(0);
    expect(freeRunAt(clips, phrases, 'piano', 3)).toBe(0);
  });

  it('is cut short by the next block on the row', () => {
    expect(freeRunAt(clips, phrases, 'piano', 4)).toBe(2);
    expect(freeRunAt(clips, phrases, 'piano', 5)).toBe(1);
  });

  it('is four bars on open row, and ignores other rows', () => {
    expect(freeRunAt(clips, phrases, 'piano', 7)).toBe(4);
    expect(freeRunAt(clips, phrases, 'strings', 0)).toBe(4);
  });
});

describe('nudging a block', () => {
  const clips = [clip('a', 'verse', 0), clip('b', 'fill', 5)];

  it('moves into free bars, but not onto a neighbour or before the song', () => {
    expect(canNudge(clips, phrases, clips[0], 1)).toBe(true);
    expect(canNudge(clips, phrases, clips[0], 2)).toBe(false);
    expect(canNudge(clips, phrases, clips[0], -1)).toBe(false);
    expect(canNudge(clips, phrases, clips[1], -1)).toBe(true);
  });
});

describe('linked blocks', () => {
  it('are a phrase placed more than once', () => {
    expect(isLinked([clip('a', 'verse', 0)], 'verse')).toBe(false);
    expect(isLinked([clip('a', 'verse', 0), clip('b', 'verse', 4, 'strings')], 'verse')).toBe(true);
  });
});

describe('the song ruler', () => {
  it('follows each bar\'s own metre, then adds empty bars in the project\'s', () => {
    const bars: Bar[] = [
      { id: '1', barIndex: 0, content: {} },
      { id: '2', barIndex: 1, timeSignature: { beatsPerMeasure: 3, beatUnit: 4 }, content: {} },
    ];
    expect(songRulerBars(bars, FOUR_FOUR, 2)).toEqual([
      { start: 0, beats: 4 },
      { start: 4, beats: 3 },
      { start: 7, beats: 4 },
      { start: 11, beats: 4 },
    ]);
  });
});

// 4/4, 3/4, then two more 4/4 bars: lines at 0, 4, 7, 11, 15.
const MIXED = [
  { start: 0, beats: 4 },
  { start: 4, beats: 3 },
  { start: 7, beats: 4 },
  { start: 11, beats: 4 },
];

describe('reading a finger against the bars', () => {
  it('holds the bar under a beat to the ruler', () => {
    expect(clampedBarAt(MIXED, -3)).toBe(0);
    expect(clampedBarAt(MIXED, 6.5)).toBe(1);
    expect(clampedBarAt(MIXED, 40)).toBe(3);
  });

  it('snaps to the nearest bar line, through a change of metre', () => {
    expect(nearestBarLine(MIXED, 5)).toBe(1);
    expect(nearestBarLine(MIXED, 6)).toBe(2);
    expect(nearestBarLine(MIXED, 99)).toBe(4);
  });

  it('measures bars in beats, carrying on past the ruler in the fallback metre', () => {
    expect(barsToBeats(MIXED, 1, 3)).toEqual({ start: 4, end: 11 });
    expect(barsToBeats(MIXED, 3, 6, 4)).toEqual({ start: 11, end: 23 });
  });
});

describe('carrying a block', () => {
  const rows = ['piano', 'bass', 'strings'];

  it('keeps the bar it was grabbed by under the finger', () => {
    // Grabbed one bar in, dropped with the finger in bar index 2 (beat 8): it starts at index 1.
    expect(moveTarget(MIXED, 8, 1, 0, rows)).toEqual({ trackId: 'piano', startBar: 1 });
  });

  it('takes the row under the finger, held to the rows there are', () => {
    expect(moveTarget(MIXED, 0, 0, 1, rows).trackId).toBe('bass');
    expect(moveTarget(MIXED, 0, 0, 9, rows).trackId).toBe('strings');
    expect(moveTarget(MIXED, 0, 0, -2, rows).trackId).toBe('piano');
  });

  it('never lands before the song', () => {
    expect(moveTarget(MIXED, 1, 3, 0, rows).startBar).toBe(0);
  });
});

describe('dragging a block\'s edge', () => {
  it('lengthens or shortens to the nearest bar line, never under a bar', () => {
    expect(resizeTarget(MIXED, 0, 10.8)).toBe(3);
    expect(resizeTarget(MIXED, 1, 0)).toBe(1);
    expect(resizeTarget(MIXED, 1, 15)).toBe(3);
  });
});

describe('dragging a section', () => {
  const from = { first: 1, end: 3 };

  it('carries both edges with the body, staying inside the song', () => {
    expect(sectionDragTarget(MIXED, 'body', from, 1, 0.5)).toEqual({ first: 0, end: 2 });
    expect(sectionDragTarget(MIXED, 'body', from, 1, 14)).toEqual({ first: 2, end: 4 });
  });

  it('moves one edge, never past the other', () => {
    expect(sectionDragTarget(MIXED, 'start', from, 0, 0.2)).toEqual({ first: 0, end: 3 });
    expect(sectionDragTarget(MIXED, 'start', from, 0, 14)).toEqual({ first: 2, end: 3 });
    expect(sectionDragTarget(MIXED, 'end', from, 0, 15)).toEqual({ first: 1, end: 4 });
    expect(sectionDragTarget(MIXED, 'end', from, 0, 0)).toEqual({ first: 1, end: 2 });
  });

  it('reads a section drawn off the bar lines as whole bars', () => {
    expect(sectionBars(MIXED, 4, 11)).toEqual({ first: 1, end: 3 });
    expect(sectionBars(MIXED, 5, 6)).toEqual({ first: 1, end: 2 });
  });
});

describe('room for a new section', () => {
  const chorus: Section = { id: 'c', name: 'Chorus', startBeat: 11, endBeat: 15 };

  it('is four bars, or up to where the next section starts', () => {
    expect(freeSectionSpan([], MIXED, 0)).toEqual({ start: 0, end: 15 });
    expect(freeSectionSpan([chorus], MIXED, 1)).toEqual({ start: 4, end: 11 });
  });

  it('is none on a bar a section covers, or outside the song', () => {
    expect(freeSectionSpan([chorus], MIXED, 3)).toBeNull();
    expect(freeSectionSpan([], MIXED, 4)).toBeNull();
  });
});
