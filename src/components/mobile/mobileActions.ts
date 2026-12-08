/**
 * The phone editor's edits, as calls into `projectStore`.
 *
 * Each is one user gesture, and each is one undo step: an edit that takes several
 * store writes (grow the phrase, shift the chords after, place the new one) makes
 * them behind the recording gate and then publishes the result once, so the history
 * subscriber in `App` sees a single change. See `asOneStep`.
 *
 * Positions are absolute beats from the open phrase's bar 0, as `mobileEdit` reads
 * them; `recordSegment` and `moveSegments` both speak that frame already.
 */
import { projectStore } from '@/store/projectStore';
import { selectionStore } from '@/store/selectionStore';
import { phraseById } from '@/engine/phrases';
import { paletteItemToSegment, type PaletteItem } from '@/engine/palette';
import { cycleSegmentInversion, shiftSegmentOctave } from '@/engine/chordOperations';
import {
  barBeatsAt,
  barsNeededFor,
  CHORD_LANE,
  chordRow,
  MELODY_LANE,
  MELODY_VELOCITY,
  placedSegments,
  rowEnd,
  startingFrom,
  type PlacedSegment,
} from '@/engine/mobileEdit';
import { generateId } from '@/utils/id';
import type { ChordSegment, Phrase, Scale } from '@/types/music';

/**
 * Run several store writes as one history entry.
 *
 * The writes happen behind the recording gate, which keeps each of them off the undo
 * stack; re-publishing the finished project afterwards then hands the history
 * subscriber one snapshot holding all of them. A gesture whose writes changed nothing
 * publishes the same project, which the history ignores.
 */
export function asOneStep(fn: () => void): void {
  const store = projectStore.getState();
  store.withRecording(fn);
  projectStore.setState({ project: projectStore.getState().project });
}

/** The phrase open in the editor, or null. */
function openPhrase(): Phrase | null {
  const { project, editingPhraseId } = projectStore.getState();
  if (!project || !editingPhraseId) return null;
  return phraseById(project.phrases, editingPhraseId);
}

/** Lengthen the open phrase so a block ending at `endBeat` fits. Not an undo step. */
function growToFit(endBeat: number): void {
  const { project, setPhraseLength } = projectStore.getState();
  const phrase = openPhrase();
  if (!project || !phrase) return;
  const bars = barsNeededFor(phrase, project.timeSignature, endBeat);
  if (bars !== null) setPhraseLength(phrase.id, bars);
}

/** Move every block of `row` from `beat` on by `delta` beats. */
function shiftRow(row: PlacedSegment[], delta: number): void {
  if (row.length === 0 || delta === 0) return;
  projectStore.getState().moveSegments(
    row.map(p => ({ segmentId: p.segment.id, absoluteBeat: Math.max(0, p.start + delta) }))
  );
}

/**
 * Open the instrument's phrase, giving it one when it has none.
 *
 * The phone edits one phrase per instrument: the first placement on its row, which
 * is the whole song for anything written here. An instrument with no placement gets a
 * four-bar phrase at the top of the song.
 *
 * @returns Whether a phrase is open on the instrument afterwards.
 */
export function openTrackPhrase(trackId: string): boolean {
  const store = projectStore.getState();
  const project = store.project;
  if (!project || !project.tracks.some(t => t.id === trackId)) return false;

  selectionStore.getState().selectTrack(trackId);
  const clip = project.clips
    .filter(c => c.trackId === trackId)
    .sort((a, b) => a.startBar - b.startBar)[0];
  if (clip) {
    if (store.editingClipId !== clip.id) store.openClip(clip.id);
    return true;
  }

  const created = store.addPhraseClip(trackId, 0, 4);
  if (!created) return false;
  projectStore.getState().openClip(created);
  return true;
}

/** Write a palette chord after the last chord, one bar long. */
export function appendChord(trackId: string, item: PaletteItem, scale: Scale): void {
  const { project } = projectStore.getState();
  const phrase = openPhrase();
  if (!project || !phrase) return;

  const placed = placedSegments(phrase, project.timeSignature);
  const start = rowEnd(chordRow(placed));
  const duration = barBeatsAt(phrase, project.timeSignature, start);
  const segment: ChordSegment = { ...paletteItemToSegment(item, duration, scale), lane: CHORD_LANE };

  asOneStep(() => {
    growToFit(start + duration);
    projectStore.getState().recordSegment(trackId, start, segment);
  });
}

/**
 * Turn a chord into another palette chord, where it stands.
 *
 * What the chord *is* comes from the palette; how it is *played* — length, register,
 * inversion, voicing, loudness — stays, so trying a different chord in a spot does
 * not throw away the work done on the one before.
 */
export function replaceChord(trackId: string, target: PlacedSegment, item: PaletteItem, scale: Scale): void {
  const fresh = paletteItemToSegment(item, target.segment.duration, scale);
  const segment: ChordSegment = {
    ...target.segment,
    kind: 'chord',
    root: fresh.root,
    quality: fresh.quality,
    romanNumeral: fresh.romanNumeral,
    chordSymbol: fresh.chordSymbol,
    tones: fresh.tones,
    scale,
    alter: undefined,
    qualityPinned: undefined,
  };
  asOneStep(() => projectStore.getState().recordSegment(trackId, target.start, segment));
}

/** Rewrite one block in place with a transformed copy of itself. */
function rewrite(trackId: string, target: PlacedSegment, segment: ChordSegment): void {
  asOneStep(() => projectStore.getState().recordSegment(trackId, target.start, segment));
}

export function invertChord(trackId: string, target: PlacedSegment): void {
  rewrite(trackId, target, cycleSegmentInversion(target.segment));
}

export function shiftChordOctave(trackId: string, target: PlacedSegment, direction: -1 | 1): void {
  rewrite(trackId, target, shiftSegmentOctave(target.segment, direction));
}

/**
 * Put a copy of a chord straight after it, pushing the chords after it along.
 *
 * @returns The copy's id, so the caller can move the selection onto it.
 */
export function duplicateChord(trackId: string, target: PlacedSegment): string | null {
  const { project } = projectStore.getState();
  const phrase = openPhrase();
  if (!project || !phrase) return null;

  const end = target.start + target.segment.duration;
  const later = startingFrom(chordRow(placedSegments(phrase, project.timeSignature)), end, target.segment.id);
  const copy: ChordSegment = { ...target.segment, id: generateId() };

  asOneStep(() => {
    growToFit(rowEnd(later) + target.segment.duration);
    growToFit(end + target.segment.duration);
    shiftRow(later, target.segment.duration);
    projectStore.getState().recordSegment(trackId, end, copy);
  });
  return copy.id;
}

/** Remove a chord and close the gap it leaves, so the row stays one run of chords. */
export function deleteChord(target: PlacedSegment): void {
  const { project } = projectStore.getState();
  const phrase = openPhrase();
  if (!project || !phrase) return;

  const later = startingFrom(
    chordRow(placedSegments(phrase, project.timeSignature)),
    target.start + target.segment.duration,
    target.segment.id
  );
  asOneStep(() => {
    projectStore.getState().removeSegments([target.segment.id]);
    shiftRow(later, -target.segment.duration);
  });
}

/** A melody note ready to write: one degree pad's pitch for one step. */
export function melodyNote(pitch: number, duration: number, scale: Scale): ChordSegment {
  return {
    id: generateId(),
    kind: 'note',
    pitch,
    duration,
    velocity: MELODY_VELOCITY,
    lane: MELODY_LANE,
    scale,
  };
}

/** Write a melody note at a beat, growing the phrase when the note runs past its end. */
export function writeNote(trackId: string, start: number, note: ChordSegment): void {
  asOneStep(() => {
    growToFit(start + note.duration);
    projectStore.getState().recordSegment(trackId, start, note);
  });
}

/** Give a melody note another pitch, keeping where it is and how long it lasts. */
export function repitchNote(trackId: string, target: PlacedSegment, pitch: number, scale: Scale): void {
  rewrite(trackId, target, { ...target.segment, pitch, scale, alter: undefined });
}

/**
 * Halve or double a melody note's length.
 *
 * Bounded between an eighth and a whole bar of 4/4 — the lengths the step button
 * offers — and kept off the next note in its lane, which `recordSegment` would
 * otherwise clear.
 */
export function resizeNote(trackId: string, target: PlacedSegment, factor: 0.5 | 2, nextStart: number | null): void {
  let duration = Math.min(4, Math.max(0.5, target.segment.duration * factor));
  if (nextStart !== null) duration = Math.min(duration, Math.max(0.5, nextStart - target.start));
  if (duration === target.segment.duration) return;
  asOneStep(() => {
    growToFit(target.start + duration);
    projectStore.getState().recordSegment(trackId, target.start, { ...target.segment, duration });
  });
}

/** Remove a melody note, leaving a rest where it was. */
export function deleteNote(target: PlacedSegment): void {
  asOneStep(() => projectStore.getState().removeSegments([target.segment.id]));
}
