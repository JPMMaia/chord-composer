import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { projectStore, setRecordingGate } from '@/store/projectStore';
import { selectionStore } from '@/store/selectionStore';
import { createUndoRedoMiddleware } from '@/engine/undoRedo';
import { phraseById } from '@/engine/phrases';
import { blockPitches, laneRow, placedSegments, type PlacedSegment } from '@/engine/mobileEdit';
import { trackLaneCount } from '@/engine/timeline';
import {
  addLane,
  editClip,
  followKey,
  melodyNote,
  moveClipTo,
  newPhraseAt,
  newSectionAt,
  nudgeClip,
  openTrackPhrase,
  removeLane,
  repeatClip,
  repitchNote,
  resetVoicing,
  resizeClip,
  resizeNote,
  setAlter,
  setBreak,
  setClipLength,
  setInversion,
  setSectionSpan,
  setSpacing,
  setTriadColour,
  setVelocity,
  shiftOctave,
  showSong,
  toggleDoubling,
  toggleTone,
  writeNote,
} from '@/components/mobile/mobileActions';
import type { Project, Scale } from '@/types/music';

const C_MAJOR: Scale = { root: 'C', type: 'major' };

/** Wired the way `App` wires it, so "one undo step" can be counted. */
let history: ReturnType<typeof createUndoRedoMiddleware<Project | null>>;
let unsubscribe: () => void;

function trackId(): string {
  return projectStore.getState().project!.tracks[0].id;
}

/** Every block of the open phrase (`notes`), one lane of it, and its length in bars. */
function rows(): { notes: PlacedSegment[]; lane: (n: number) => PlacedSegment[]; bars: number } {
  const { project, editingPhraseId } = projectStore.getState();
  const phrase = phraseById(project!.phrases, editingPhraseId!)!;
  const placed = placedSegments(phrase, project!.timeSignature);
  return { notes: placed, lane: n => laneRow(placed, n), bars: phrase.bars.length };
}

/** A C major triad written as a note with its 3rd and 5th stacked on, at a beat. */
function triadAt(start: number, pitch = 60, lane = 0): PlacedSegment {
  writeNote(trackId(), start, melodyNote(pitch, 1, C_MAJOR, lane));
  const find = () => rows().lane(lane).find(p => p.start === start)!;
  toggleTone(trackId(), find(), 1, C_MAJOR);
  toggleTone(trackId(), find(), 2, C_MAJOR);
  return find();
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

describe('melody', () => {
  it('writes notes into the first lane by default', () => {
    writeNote(trackId(), 0, melodyNote(64, 1, C_MAJOR));
    writeNote(trackId(), 1, melodyNote(67, 1, C_MAJOR));
    expect(rows().lane(0).map(n => [n.start, n.segment.pitch])).toEqual([
      [0, 64],
      [1, 67],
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

describe('lanes', () => {
  it('lets notes in different lanes overlap, where one lane would clear them', () => {
    writeNote(trackId(), 0, melodyNote(60, 4, C_MAJOR, 0));
    writeNote(trackId(), 0, melodyNote(64, 1, C_MAJOR, 1));
    writeNote(trackId(), 1, melodyNote(67, 1, C_MAJOR, 1));

    expect(rows().lane(0).map(n => [n.start, n.segment.pitch, n.segment.duration])).toEqual([[0, 60, 4]]);
    expect(rows().lane(1).map(n => [n.start, n.segment.pitch])).toEqual([
      [0, 64],
      [1, 67],
    ]);
    // Writing in a lane gives the instrument that lane.
    expect(trackLaneCount(projectStore.getState().project!.tracks[0])).toBe(2);
  });

  it('removes a lane with its notes, moving the lanes above down, in one undo step', () => {
    writeNote(trackId(), 0, melodyNote(60, 4, C_MAJOR, 0));
    writeNote(trackId(), 0, melodyNote(64, 1, C_MAJOR, 1));
    writeNote(trackId(), 1, melodyNote(67, 1, C_MAJOR, 1));
    writeNote(trackId(), 2, melodyNote(72, 2, C_MAJOR, 2));
    const before = projectStore.getState().project;

    removeLane(trackId(), 1);

    expect(rows().lane(0).map(n => [n.start, n.segment.pitch])).toEqual([[0, 60]]);
    expect(rows().lane(1).map(n => [n.start, n.segment.pitch, n.segment.duration])).toEqual([[2, 72, 2]]);
    expect(rows().lane(2)).toEqual([]);
    expect(trackLaneCount(projectStore.getState().project!.tracks[0])).toBe(2);

    undo();
    expect(projectStore.getState().project).toBe(before);
  });

  it('removes an empty lane', () => {
    addLane(trackId());
    removeLane(trackId(), 1);
    expect(trackLaneCount(projectStore.getState().project!.tracks[0])).toBe(1);
  });

  it("keeps an instrument's only lane", () => {
    writeNote(trackId(), 0, melodyNote(60, 1, C_MAJOR));
    const before = projectStore.getState().project;
    removeLane(trackId(), 0);
    expect(projectStore.getState().project).toBe(before);
  });

  it('adds an empty lane to write in', () => {
    expect(addLane(trackId())).toBe(1);
    expect(trackLaneCount(projectStore.getState().project!.tracks[0])).toBe(2);
    expect(addLane(trackId())).toBe(2);
    expect(trackLaneCount(projectStore.getState().project!.tracks[0])).toBe(3);
  });
});

describe('stacking tones', () => {
  const sounding = (p: PlacedSegment) => blockPitches(p.segment, C_MAJOR);

  it('adds a 3rd to a note in one undo step, keeping it in its lane', () => {
    writeNote(trackId(), 2, melodyNote(64, 2, C_MAJOR, 1));
    const before = projectStore.getState().project;

    toggleTone(trackId(), rows().notes[0], 1, C_MAJOR);

    expect(rows().notes.map(n => [n.start, n.segment.duration, n.segment.lane])).toEqual([[2, 2, 1]]);
    expect(sounding(rows().notes[0])).toEqual([64, 67]);

    undo();
    expect(projectStore.getState().project).toBe(before);
  });

  it('stacks a 5th and 7th, and takes the 3rd away again', () => {
    writeNote(trackId(), 0, melodyNote(60, 1, C_MAJOR));
    for (const tone of [1, 2, 3]) toggleTone(trackId(), rows().notes[0], tone, C_MAJOR);
    expect(sounding(rows().notes[0])).toEqual([60, 64, 67, 71]);
    expect(rows().notes[0].segment.chordSymbol).toBe('Cmaj7');

    toggleTone(trackId(), rows().notes[0], 1, C_MAJOR);
    expect(sounding(rows().notes[0])).toEqual([60, 67, 71]);
  });

  it('turns every added tone off back to the note it was', () => {
    writeNote(trackId(), 0, melodyNote(64, 1, C_MAJOR));
    toggleTone(trackId(), rows().notes[0], 1, C_MAJOR);
    toggleTone(trackId(), rows().notes[0], 1, C_MAJOR);
    expect(sounding(rows().notes[0])).toEqual([64]);
  });

  it('adds a 4th to a melody note, a fourth above it in the key', () => {
    writeNote(trackId(), 0, melodyNote(64, 1, C_MAJOR));
    toggleTone(trackId(), rows().notes[0], 5, C_MAJOR);
    expect(sounding(rows().notes[0])).toEqual([64, 69]);
    expect(rows().notes[0].segment.chordSymbol).toBe('Esus4(no5)');
  });

  it('gives a chord its 7th', () => {
    toggleTone(trackId(), triadAt(0), 3, C_MAJOR);
    expect(rows().notes[0].segment.chordSymbol).toBe('Cmaj7');
    expect(sounding(rows().notes[0])).toEqual([60, 64, 67, 71]);
  });

  it('repitches a harmonised note, keeping its stack', () => {
    writeNote(trackId(), 0, melodyNote(64, 1, C_MAJOR));
    toggleTone(trackId(), rows().notes[0], 1, C_MAJOR);

    repitchNote(trackId(), rows().notes[0], 65, C_MAJOR);
    expect(sounding(rows().notes[0])).toEqual([65, 69]);

    // Out of the key there are no thirds to stack: it is left a plain note.
    repitchNote(trackId(), rows().notes[0], 66, C_MAJOR);
    expect(rows().notes[0].segment).toMatchObject({ kind: 'note', pitch: 66 });
  });

  it('leaves a note outside the key as it is', () => {
    writeNote(trackId(), 0, melodyNote(61, 1, C_MAJOR));
    const before = projectStore.getState().project;
    toggleTone(trackId(), rows().notes[0], 1, C_MAJOR);
    toggleDoubling(trackId(), rows().notes[0], 0, 1, C_MAJOR);
    expect(projectStore.getState().project).toBe(before);
  });
});

describe('octave doublings', () => {
  const sounding = (p: PlacedSegment) => blockPitches(p.segment, C_MAJOR);

  it('doubles a note an octave up in one undo step, and takes it away again', () => {
    writeNote(trackId(), 0, melodyNote(64, 1, C_MAJOR));
    const before = projectStore.getState().project;

    toggleDoubling(trackId(), rows().notes[0], 0, 1, C_MAJOR);
    expect(rows().notes).toHaveLength(1);
    expect(sounding(rows().notes[0])).toEqual([64, 76]);

    undo();
    expect(projectStore.getState().project).toBe(before);

    toggleDoubling(trackId(), rows().notes[0], 0, 1, C_MAJOR);
    toggleDoubling(trackId(), rows().notes[0], 0, 1, C_MAJOR);
    expect(sounding(rows().notes[0])).toEqual([64]);
  });

  it("doubles a chord's root an octave up", () => {
    toggleDoubling(trackId(), triadAt(0), 0, 1, C_MAJOR);
    expect(sounding(rows().notes[0])).toEqual([60, 64, 67, 72]);
  });
});

describe('the desktop options, on the phone', () => {
  const sounding = (p: PlacedSegment) => blockPitches(p.segment, C_MAJOR);

  it('inverts a chord in one undo step', () => {
    const triad = triadAt(0);
    const before = projectStore.getState().project;

    setInversion(trackId(), triad, 1, C_MAJOR);
    expect(rows().notes[0].segment.inversion).toBe(1);
    expect(sounding(rows().notes[0])).toEqual([64, 67, 72]);

    undo();
    expect(projectStore.getState().project).toBe(before);
  });

  it('arpeggiates and strums a chord, and plays it as a block again', () => {
    setBreak(trackId(), triadAt(0), { mode: 'arpeggio', pattern: 'upDown' }, C_MAJOR);
    expect(rows().notes[0].segment.voicing?.break).toEqual({ mode: 'arpeggio', pattern: 'upDown' });

    setBreak(trackId(), rows().notes[0], { mode: 'strum', spreadBeats: 1 / 32, direction: 'down' }, C_MAJOR);
    expect(rows().notes[0].segment.voicing?.break).toMatchObject({ mode: 'strum', direction: 'down' });

    setBreak(trackId(), rows().notes[0], null, C_MAJOR);
    expect(rows().notes[0].segment.voicing?.break).toBeUndefined();
  });

  it('spaces a chord, and resets the voicing', () => {
    setSpacing(trackId(), triadAt(0), 'open', C_MAJOR);
    expect(rows().notes[0].segment.voicing?.spacing).toBe('open');
    resetVoicing(trackId(), rows().notes[0], C_MAJOR);
    expect(rows().notes[0].segment.voicing).toBeUndefined();
  });

  it("recolours a chord's triad, and hands it back to the key", () => {
    setTriadColour(trackId(), triadAt(0), 'minor', C_MAJOR);
    expect(rows().notes[0].segment).toMatchObject({ quality: 'minor', qualityPinned: true });
    expect(sounding(rows().notes[0])).toEqual([60, 63, 67]);

    followKey(trackId(), rows().notes[0], C_MAJOR);
    expect(rows().notes[0].segment).toMatchObject({ quality: 'major' });
    expect(rows().notes[0].segment.qualityPinned).toBeUndefined();
  });

  it('leaves a single note a note when an option has nothing to do on it', () => {
    writeNote(trackId(), 0, melodyNote(64, 1, C_MAJOR));
    const before = projectStore.getState().project;
    setBreak(trackId(), rows().notes[0], null, C_MAJOR);
    resetVoicing(trackId(), rows().notes[0], C_MAJOR);
    expect(projectStore.getState().project).toBe(before);
    expect(rows().notes[0].segment.kind).toBe('note');
  });

  it('sets a note\'s velocity without making it a chord, the whole drag one undo step', () => {
    writeNote(trackId(), 0, melodyNote(64, 1, C_MAJOR));
    const before = projectStore.getState().project;

    setVelocity(trackId(), rows().notes[0], 40, true);
    setVelocity(trackId(), rows().notes[0], 30, true);
    setVelocity(trackId(), rows().notes[0], 30);
    expect(rows().notes[0].segment).toMatchObject({ kind: 'note', velocity: 30 });

    undo();
    expect(projectStore.getState().project).toBe(before);
  });

  it('sharpens a note, and moves a block an octave', () => {
    writeNote(trackId(), 0, melodyNote(65, 1, C_MAJOR));
    setAlter(trackId(), rows().notes[0], 1, C_MAJOR);
    expect(rows().notes[0].segment.pitch).toBe(66);

    shiftOctave(trackId(), rows().notes[0], 1);
    expect(rows().notes[0].segment.pitch).toBe(78);

    shiftOctave(trackId(), triadAt(4), -1);
    expect(sounding(rows().lane(0)[1])).toEqual([48, 52, 55]);
  });
});

describe('the song screen', () => {
  const clips = () => projectStore.getState().project!.clips;
  const firstClip = () => clips().find(c => c.trackId === trackId() && c.startBar === 0)!;

  it('closes the phrase, so Play plays the song', () => {
    showSong();
    expect(projectStore.getState().editingPhraseId).toBeNull();
  });

  it('starts a new phrase in an empty bar, as long as the room before the next block', () => {
    showSong();
    // The instrument's own phrase covers bars 1-4; one more is placed at bar 7.
    const later = newPhraseAt(trackId(), 6);
    expect(later).not.toBeNull();
    const id = newPhraseAt(trackId(), 4);
    const placed = clips().find(c => c.id === id)!;
    const phrase = phraseById(projectStore.getState().project!.phrases, placed.phraseId)!;
    expect(phrase.bars.length).toBe(2);
    expect(newPhraseAt(trackId(), 1)).toBeNull();
  });

  it('copies a block right after itself with music of its own, or linked to the same music', () => {
    writeNote(trackId(), 0, melodyNote(60, 1, C_MAJOR));
    showSong();
    const copyId = repeatClip(firstClip().id, false);
    const copy = clips().find(c => c.id === copyId)!;
    expect(copy.startBar).toBe(4);
    expect(copy.phraseId).not.toBe(firstClip().phraseId);

    const linkId = repeatClip(firstClip().id, true);
    const link = clips().find(c => c.id === linkId)!;
    expect(link.startBar).toBe(8);
    expect(link.phraseId).toBe(firstClip().phraseId);
  });

  it('opens the block that was picked, not the instrument\'s first one', () => {
    showSong();
    const link = repeatClip(firstClip().id, true)!;
    expect(editClip(link)).toBe(true);
    expect(projectStore.getState().editingClipId).toBe(link);
  });

  it('nudges a block a bar at a time, and refuses to move onto a neighbour', () => {
    showSong();
    const second = newPhraseAt(trackId(), 5)!;
    nudgeClip(firstClip().id, 1);
    expect(clips().find(c => c.startBar === 1)).toBeDefined();
    nudgeClip(clips().find(c => c.startBar === 1)!.id, 1);
    expect(clips().find(c => c.startBar === 2)).toBeUndefined();
    expect(clips().find(c => c.id === second)!.startBar).toBe(5);
  });

  it('resizes a phrase by whole bars, never below one, as one undo step', () => {
    showSong();
    const id = firstClip().id;
    const length = () => phraseById(projectStore.getState().project!.phrases, clips().find(c => c.id === id)!.phraseId)!.bars.length;
    const before = projectStore.getState().project;
    resizeClip(id, 1);
    expect(length()).toBe(5);
    undo();
    expect(projectStore.getState().project).toBe(before);
    for (let i = 0; i < 6; i++) resizeClip(id, -1);
    expect(length()).toBe(1);
  });
});

describe('dragging on the song screen', () => {
  const clips = () => projectStore.getState().project!.clips;
  const ownClip = () => clips().find(c => c.trackId === trackId())!;

  it('moves a block onto another instrument\'s row, as one undo step', () => {
    const strings = projectStore.getState().addTrack()!;
    showSong();
    const before = projectStore.getState().project;
    const id = ownClip().id;

    expect(moveClipTo(id, strings, 2)).toBe(true);
    expect(clips().find(c => c.id === id)).toMatchObject({ trackId: strings, startBar: 2 });
    expect(selectionStore.getState().selectedTrackId).toBe(strings);

    undo();
    expect(projectStore.getState().project).toBe(before);
  });

  it('leaves everything alone when the drop would touch another block', () => {
    showSong();
    newPhraseAt(trackId(), 6);
    const before = projectStore.getState().project;
    expect(moveClipTo(ownClip().id, trackId(), 4)).toBe(false);
    expect(projectStore.getState().project).toBe(before);
  });

  it('sets a phrase\'s length from an edge drag, never below one bar', () => {
    showSong();
    const id = ownClip().id;
    const length = () => phraseById(projectStore.getState().project!.phrases, ownClip().phraseId)!.bars.length;
    setClipLength(id, 6);
    expect(length()).toBe(6);
    setClipLength(id, 0);
    expect(length()).toBe(1);
    expect(clips().find(c => c.id === id)).toBeDefined();
  });

  it('draws a section and moves it, each as one undo step', () => {
    showSong();
    const id = newSectionAt(0, 8)!;
    const section = () => projectStore.getState().project!.sections!.find(s => s.id === id)!;
    expect(section()).toMatchObject({ startBeat: 0, endBeat: 8 });

    const before = projectStore.getState().project;
    setSectionSpan(id, 4, 16);
    expect(section()).toMatchObject({ startBeat: 4, endBeat: 16 });
    undo();
    expect(projectStore.getState().project).toBe(before);
  });
});
