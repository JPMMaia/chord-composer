import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { projectStore, setRecordingGate } from '@/store/projectStore';
import { selectionStore } from '@/store/selectionStore';
import { createUndoRedoMiddleware } from '@/engine/undoRedo';
import { phraseById } from '@/engine/phrases';
import { getPaletteItems } from '@/engine/palette';
import { chordRow, melodyRow, placedSegments, type PlacedSegment } from '@/engine/mobileEdit';
import {
  appendChord,
  deleteChord,
  duplicateChord,
  invertChord,
  melodyNote,
  openTrackPhrase,
  replaceChord,
  repitchNote,
  resizeNote,
  writeNote,
} from '@/components/mobile/mobileActions';
import type { Project, Scale } from '@/types/music';

const C_MAJOR: Scale = { root: 'C', type: 'major' };
const PALETTE = getPaletteItems(C_MAJOR, 3, 4);
const [I, , , IV, V, vi] = PALETTE;

/** Wired the way `App` wires it, so "one undo step" can be counted. */
let history: ReturnType<typeof createUndoRedoMiddleware<Project | null>>;
let unsubscribe: () => void;

function trackId(): string {
  return projectStore.getState().project!.tracks[0].id;
}

function rows(): { chords: PlacedSegment[]; notes: PlacedSegment[]; bars: number } {
  const { project, editingPhraseId } = projectStore.getState();
  const phrase = phraseById(project!.phrases, editingPhraseId!)!;
  const placed = placedSegments(phrase, project!.timeSignature);
  return { chords: chordRow(placed), notes: melodyRow(placed), bars: phrase.bars.length };
}

function numerals(): string[] {
  return rows().chords.map(c => c.segment.romanNumeral ?? '?');
}

function undo(): void {
  history.undo();
  projectStore.setState({ project: history.current() });
}

beforeEach(() => {
  projectStore.getState().resetProject();
  projectStore.getState().createProject();
  selectionStore.getState().clearSelection();
  for (let i = 0; i < 4; i++) projectStore.getState().addBar();

  history = createUndoRedoMiddleware<Project | null>(projectStore.getState().project, 50);
  setRecordingGate(history.setRecording);
  unsubscribe = projectStore.subscribe(state => history.pushState(state.project));

  expect(openTrackPhrase(trackId())).toBe(true);
});

afterEach(() => {
  unsubscribe();
});

describe('opening an instrument', () => {
  it('gives an instrument with no phrase a four-bar one, and opens it', () => {
    const { project, editingPhraseId } = projectStore.getState();
    expect(project!.clips).toHaveLength(1);
    expect(editingPhraseId).toBe(project!.phrases[0].id);
    expect(rows().bars).toBe(4);
  });

  it('reopens the phrase it already has rather than making another', () => {
    openTrackPhrase(trackId());
    expect(projectStore.getState().project!.clips).toHaveLength(1);
  });
});

describe('chords', () => {
  it('appends one bar per chord, end to end', () => {
    appendChord(trackId(), I, C_MAJOR);
    appendChord(trackId(), vi, C_MAJOR);
    appendChord(trackId(), IV, C_MAJOR);

    expect(numerals()).toEqual(['I', 'vi', 'IV']);
    expect(rows().chords.map(c => [c.start, c.segment.duration, c.segment.lane])).toEqual([
      [0, 4, 0],
      [4, 4, 0],
      [8, 4, 0],
    ]);
  });

  it('grows the phrase for a chord past its end, in one undo step', () => {
    for (const item of [I, vi, IV, V]) appendChord(trackId(), item, C_MAJOR);
    const before = projectStore.getState().project;

    appendChord(trackId(), I, C_MAJOR);
    expect(rows().bars).toBe(5);
    expect(numerals()).toEqual(['I', 'vi', 'IV', 'V', 'I']);

    undo();
    expect(projectStore.getState().project).toBe(before);
  });

  it('replaces a chord in place, keeping how it is played', () => {
    appendChord(trackId(), I, C_MAJOR);
    appendChord(trackId(), IV, C_MAJOR);
    invertChord(trackId(), rows().chords[1]);
    const voiced = rows().chords[1];

    replaceChord(trackId(), voiced, V, C_MAJOR);

    const replaced = rows().chords[1];
    expect(numerals()).toEqual(['I', 'V']);
    expect(replaced.segment.id).toBe(voiced.segment.id);
    expect(replaced.start).toBe(4);
    expect(replaced.segment.inversion).toBe(1);
  });

  it('duplicates a chord straight after itself, pushing the rest along', () => {
    for (const item of [I, vi, IV, V]) appendChord(trackId(), item, C_MAJOR);
    const before = projectStore.getState().project;

    const copy = duplicateChord(trackId(), rows().chords[1]);

    expect(numerals()).toEqual(['I', 'vi', 'vi', 'IV', 'V']);
    expect(rows().chords[2].segment.id).toBe(copy);
    expect(rows().chords.map(c => c.start)).toEqual([0, 4, 8, 12, 16]);
    expect(rows().bars).toBe(5);

    undo();
    expect(projectStore.getState().project).toBe(before);
  });

  it('deletes a chord and closes the gap, in one undo step', () => {
    for (const item of [I, vi, IV, V]) appendChord(trackId(), item, C_MAJOR);
    const before = projectStore.getState().project;

    deleteChord(rows().chords[1]);

    expect(numerals()).toEqual(['I', 'IV', 'V']);
    expect(rows().chords.map(c => c.start)).toEqual([0, 4, 8]);

    undo();
    expect(projectStore.getState().project).toBe(before);
  });

  it('deletes the last chord in one undo step too', () => {
    appendChord(trackId(), I, C_MAJOR);
    appendChord(trackId(), V, C_MAJOR);
    const before = projectStore.getState().project;

    deleteChord(rows().chords[1]);
    expect(numerals()).toEqual(['I']);

    undo();
    expect(projectStore.getState().project).toBe(before);
  });
});

describe('melody', () => {
  it('writes notes in their own lane, under the chords, without disturbing them', () => {
    appendChord(trackId(), I, C_MAJOR);
    writeNote(trackId(), 0, melodyNote(64, 1, C_MAJOR));
    writeNote(trackId(), 1, melodyNote(67, 1, C_MAJOR));

    expect(numerals()).toEqual(['I']);
    expect(rows().notes.map(n => [n.start, n.segment.pitch, n.segment.lane])).toEqual([
      [0, 64, 1],
      [1, 67, 1],
    ]);
  });

  it('grows the phrase for a note past its end', () => {
    writeNote(trackId(), 15, melodyNote(60, 2, C_MAJOR));
    expect(rows().bars).toBe(5);
    expect(rows().notes[0].start).toBe(15);
  });

  it('repitches a note where it stands', () => {
    writeNote(trackId(), 2, melodyNote(64, 2, C_MAJOR));
    repitchNote(trackId(), rows().notes[0], 69, C_MAJOR);
    expect(rows().notes.map(n => [n.start, n.segment.duration, n.segment.pitch])).toEqual([[2, 2, 69]]);
  });

  it('lengthens a note only up to the next one', () => {
    writeNote(trackId(), 0, melodyNote(64, 1, C_MAJOR));
    writeNote(trackId(), 1.5, melodyNote(67, 1, C_MAJOR));

    resizeNote(trackId(), rows().notes[0], 2, 1.5);

    expect(rows().notes.map(n => [n.start, n.segment.duration])).toEqual([
      [0, 1.5],
      [1.5, 1],
    ]);
  });
});
