/**
 * The phone editor's edits, as calls into `projectStore`.
 *
 * Each is one user gesture, and each is one undo step: an edit that takes several
 * store writes (grow the phrase, then place the block) makes
 * them behind the recording gate and then publishes the result once, so the history
 * subscriber in `App` sees a single change. See `asOneStep`.
 *
 * Positions are absolute beats from the open phrase's bar 0, as `mobileEdit` reads
 * them; `recordSegment` and `moveSegments` both speak that frame already.
 */
import { projectStore } from '@/store/projectStore';
import { selectionStore } from '@/store/selectionStore';
import { canPlaceClip, clipEndBar, freeBarAfter, phraseById } from '@/engine/phrases';
import { canNudge, freeRunAt } from '@/engine/mobileArrange';
import { nameSegment } from '@/engine/palette';
import {
  alterSegment,
  shiftSegmentOctave,
  withDiatonicQuality,
  withSeventhColour,
  withToggledTone,
  withTriadColour,
} from '@/engine/chordOperations';
import { withBreak, withInversion, withoutVoicing, withSpacing, withToggledDoubling, withVelocity } from '@/engine/voicing';
import { degreeOfSegment, diatonicChordAt, type SeventhColour, type TriadColour } from '@/engine/chords';
import { segmentScale } from '@/engine/scales';
import {
  barsNeededFor,
  laneCountOf,
  laneRow,
  MELODY_VELOCITY,
  noteToStack,
  placedSegments,
  type PlacedSegment,
} from '@/engine/mobileEdit';
import { laneOf, trackLaneCount } from '@/engine/timeline';
import { generateId } from '@/utils/id';
import {
  MAX_CHORD_TONE,
  type ChordSegment,
  type Phrase,
  type Scale,
  type SegmentBreak,
  type SpacingPreset,
} from '@/types/music';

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

/** Rewrite one block in place with a transformed copy of itself. */
function rewrite(trackId: string, target: PlacedSegment, segment: ChordSegment): void {
  asOneStep(() => projectStore.getState().recordSegment(trackId, target.start, segment));
}

/** Move a block an octave: a note by twelve semitones, a stack by its register. */
export function shiftOctave(trackId: string, target: PlacedSegment, direction: -1 | 1): void {
  rewrite(trackId, target, shiftSegmentOctave(target.segment, direction));
}

/** A note ready to write: one degree pad's pitch for one step, in one lane. */
export function melodyNote(pitch: number, duration: number, scale: Scale, lane = 0): ChordSegment {
  return {
    id: generateId(),
    kind: 'note',
    pitch,
    duration,
    velocity: MELODY_VELOCITY,
    lane: lane > 0 ? lane : undefined,
    scale,
  };
}

/** Write a note at a beat, growing the phrase when the note runs past its end. */
export function writeNote(trackId: string, start: number, note: ChordSegment): void {
  asOneStep(() => {
    growToFit(start + note.duration);
    projectStore.getState().recordSegment(trackId, start, note);
  });
}

/**
 * Give a melody note another pitch, keeping where it is and how long it lasts.
 *
 * A harmonised note moves its root and keeps its stack — which tones, which
 * doublings — re-spelled in thirds of the scale from the new degree, so a 3rd on E
 * in C major is G. A pitch outside the scale has no degree to stack from, and
 * leaves a plain note there.
 */
export function repitchNote(trackId: string, target: PlacedSegment, pitch: number, scale: Scale): void {
  if (target.segment.kind === 'note') {
    rewrite(trackId, target, { ...target.segment, pitch, scale, alter: undefined });
    return;
  }
  const plain: ChordSegment = {
    ...target.segment,
    kind: 'note',
    pitch,
    scale,
    alter: undefined,
    root: undefined,
    quality: undefined,
    qualityPinned: undefined,
    romanNumeral: undefined,
    chordSymbol: undefined,
    octave: undefined,
    tones: undefined,
    inversion: undefined,
    voicing: undefined,
  };
  const moved = noteToStack(plain, scale);
  if (!moved) {
    rewrite(trackId, target, plain);
    return;
  }
  const tones = target.segment.tones ?? [0];
  const quality = diatonicChordAt(scale, degreeOfSegment(moved, scale), tones.some(t => t >= 3 && t <= MAX_CHORD_TONE) ? 4 : 3)?.quality;
  const stacked: ChordSegment = {
    ...moved,
    tones,
    quality: quality ?? moved.quality,
    inversion: target.segment.inversion,
    voicing: target.segment.voicing,
  };
  rewrite(trackId, target, { ...stacked, ...nameSegment(stacked, scale) });
}

/**
 * A block ready for stack edits: itself when it already names a degree, a single
 * note turned into a one-tone stack at its own pitch, or null for a note outside the
 * scale.
 */
function asStack(segment: ChordSegment, scale: Scale): ChordSegment | null {
  return segment.kind === 'note' ? noteToStack(segment, scale) : segment;
}

/**
 * Switch a chord tone — 3rd, 5th, 7th, 9th — on or off, on a chord or on a melody note.
 *
 * The desktop inspector's tone toggles, as one undo step. A melody note becomes a
 * stack at its own pitch and stays on the melody row; switching every added tone off
 * leaves a one-tone stack that sounds the note it was.
 */
export function toggleTone(trackId: string, target: PlacedSegment, tone: number, scale: Scale): void {
  const own = segmentScale(target.segment, scale);
  const stack = asStack(target.segment, own);
  if (!stack) return;
  rewrite(trackId, target, withToggledTone(stack, own, tone));
}

/**
 * Add a copy of one chord tone an octave up or down, or take it away again.
 *
 * The desktop inspector's doublings, as one undo step; a melody note becomes a
 * one-tone stack first, so "Root +8ve" on it is the note in octaves.
 */
export function toggleDoubling(
  trackId: string,
  target: PlacedSegment,
  tone: number,
  octaves: 1 | -1,
  scale: Scale
): void {
  const stack = asStack(target.segment, segmentScale(target.segment, scale));
  if (!stack) return;
  rewrite(trackId, target, withToggledDoubling(stack, tone, octaves));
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

/**
 * Rewrite a block as a stack transformed by `fn`, as one undo step.
 *
 * A single note becomes a one-tone stack at its own pitch first, so the desktop's
 * chord edits apply to it; a note outside the key has no stack and is left alone.
 */
function transformStack(
  trackId: string,
  target: PlacedSegment,
  scale: Scale,
  fn: (stack: ChordSegment, scale: Scale) => ChordSegment
): void {
  const own = segmentScale(target.segment, scale);
  const stack = asStack(target.segment, own);
  if (!stack) return;
  const next = fn(stack, own);
  // Nothing to do leaves a note a note, rather than turning it into a stack for nothing.
  if (next === stack) return;
  rewrite(trackId, target, next);
}

export function setInversion(trackId: string, target: PlacedSegment, inversion: number, scale: Scale): void {
  transformStack(trackId, target, scale, (stack, own) => withInversion(stack, own, inversion));
}

export function setSpacing(trackId: string, target: PlacedSegment, preset: SpacingPreset, scale: Scale): void {
  transformStack(trackId, target, scale, (stack, own) => withSpacing(stack, own, preset));
}

/** Arpeggiate or strum a block; null plays it as one block again. */
export function setBreak(trackId: string, target: PlacedSegment, spec: SegmentBreak | null, scale: Scale): void {
  transformStack(trackId, target, scale, stack => withBreak(stack, spec));
}

/** Back to close position, sounded as a block. */
export function resetVoicing(trackId: string, target: PlacedSegment, scale: Scale): void {
  transformStack(trackId, target, scale, withoutVoicing);
}

export function setTriadColour(trackId: string, target: PlacedSegment, triad: TriadColour, scale: Scale): void {
  transformStack(trackId, target, scale, (stack, own) => withTriadColour(stack, own, triad));
}

export function setSeventhColour(
  trackId: string,
  target: PlacedSegment,
  seventh: SeventhColour | undefined,
  scale: Scale
): void {
  transformStack(trackId, target, scale, (stack, own) => withSeventhColour(stack, own, seventh));
}

/** Drop a pinned colour and take the quality the key spells again. */
export function followKey(trackId: string, target: PlacedSegment, scale: Scale): void {
  transformStack(trackId, target, scale, withDiatonicQuality);
}

/**
 * How hard a block sounds. A note stays a note: velocity needs no stack.
 *
 * @param live - A mid-drag write, kept off the undo history. The release always
 *   commits, even at the value the drag left, so the whole drag is one undo step.
 */
export function setVelocity(trackId: string, target: PlacedSegment, velocity: number, live = false): void {
  const next = withVelocity(target.segment, velocity);
  if (live) {
    projectStore.getState().withRecording(() => projectStore.getState().recordSegment(trackId, target.start, next));
    return;
  }
  rewrite(trackId, target, next);
}

/** ♭ ♮ ♯ against the block's degree: a note's pitch, a stack's root. */
export function setAlter(trackId: string, target: PlacedSegment, alter: number, scale: Scale): void {
  const next = alterSegment(target.segment, segmentScale(target.segment, scale), alter);
  if (next !== target.segment) rewrite(trackId, target, next);
}

/**
 * Give the instrument one more lane to write in.
 *
 * Writing to a lane grows the count on its own; this is for showing the empty lane
 * before anything is in it.
 *
 * @returns The new lane's index.
 */
export function addLane(trackId: string): number | null {
  const { project, setTrackLaneCount } = projectStore.getState();
  const track = project?.tracks.find(t => t.id === trackId);
  const phrase = openPhrase();
  if (!project || !track) return null;
  const count = laneCountOf(phrase ? placedSegments(phrase, project.timeSignature) : [], trackLaneCount(track));
  setTrackLaneCount(trackId, count + 1);
  return count;
}

/**
 * Take a lane away, notes and all, as one undo step.
 *
 * The lanes above it move down one, keeping their beats, so the lanes stay numbered
 * without a gap. The instrument shows one lane fewer afterwards — unless another of
 * its phrases still fills the top lane, which the store will not hide; the lane is
 * still emptied and closed up in this phrase. An instrument's only lane is kept.
 */
export function removeLane(trackId: string, lane: number): void {
  const { project } = projectStore.getState();
  const track = project?.tracks.find(t => t.id === trackId);
  const phrase = openPhrase();
  if (!project || !track || !phrase) return;
  const placed = placedSegments(phrase, project.timeSignature);
  const count = laneCountOf(placed, trackLaneCount(track));
  if (count <= 1 || lane < 0 || lane >= count) return;

  const doomed = laneRow(placed, lane).map(p => p.segment.id);
  const above = placed.filter(p => laneOf(p.segment) > lane);
  asOneStep(() => {
    const store = projectStore.getState();
    if (doomed.length > 0) store.removeSegments(doomed);
    if (above.length > 0) {
      projectStore
        .getState()
        .moveSegments(above.map(p => ({ segmentId: p.segment.id, absoluteBeat: p.start, lane: laneOf(p.segment) - 1 })));
    }
    projectStore.getState().setTrackLaneCount(trackId, count - 1);
  });
}

// ── The song screen ─────────────────────────────────────────────────────────────

/**
 * Show the song: close the open phrase, so Play plays the arrangement under the
 * song's own range and repeat instead of auditioning one placement.
 */
export function showSong(): void {
  const store = projectStore.getState();
  if (store.editingPhraseId) store.closePhrase();
}

/**
 * Open one placement in the phrase editor — this block, not the instrument's first.
 *
 * @returns Whether it opened.
 */
export function editClip(clipId: string): boolean {
  const store = projectStore.getState();
  if (!store.project?.clips.some(c => c.id === clipId)) return false;
  store.openClip(clipId);
  return projectStore.getState().editingClipId === clipId;
}

/**
 * Start a new phrase on an empty stretch of a row: four bars, or as many as fit
 * before the next block.
 *
 * @returns The new block's id, or null when the bar is taken.
 */
export function newPhraseAt(trackId: string, bar: number): string | null {
  const { project, addPhraseClip } = projectStore.getState();
  if (!project) return null;
  const length = freeRunAt(project.clips, project.phrases, trackId, bar);
  if (length <= 0) return null;
  return addPhraseClip(trackId, bar, length);
}

/** Place a phrase from the library on a row — a linked placement of the same music. */
export function placePhraseAt(phraseId: string, trackId: string, bar: number): string | null {
  return projectStore.getState().placePhrase(phraseId, trackId, bar);
}

/**
 * Play a block again, right after itself — or at the first bar past it with room.
 *
 * @param linked - Share the music, so an edit to either reaches both; otherwise the
 *   copy gets a phrase of its own.
 * @returns The new block's id, or null.
 */
export function repeatClip(clipId: string, linked: boolean): string | null {
  const store = projectStore.getState();
  const project = store.project;
  const clip = project?.clips.find(c => c.id === clipId);
  if (!project || !clip) return null;
  const at = freeBarAfter(project.clips, project.phrases, clip);
  return linked ? store.linkClip(clipId, clip.trackId, at) : store.duplicateClip(clipId, clip.trackId, at);
}

/** Slide a block along its row by whole bars; refused when it would touch another. */
export function nudgeClip(clipId: string, delta: number): void {
  const store = projectStore.getState();
  const project = store.project;
  const clip = project?.clips.find(c => c.id === clipId);
  if (!project || !clip || !canNudge(project.clips, project.phrases, clip, delta)) return;
  store.moveClip(clipId, clip.trackId, clip.startBar + delta);
}

/**
 * Lengthen or shorten a block's phrase by whole bars — every placement of it, since
 * they share the music. Never below one bar. A neighbour in the way is pushed along.
 */
export function resizeClip(clipId: string, delta: number): void {
  const store = projectStore.getState();
  const project = store.project;
  const clip = project?.clips.find(c => c.id === clipId);
  if (!project || !clip) return;
  const length = clipEndBar(clip, project.phrases) - clip.startBar;
  const next = Math.max(1, length + delta);
  if (next !== length) store.setPhraseLength(clip.phraseId, next);
}

/**
 * Put a block down where a drag left it, on any row: one undo step, or nothing at all
 * when it would touch another block.
 *
 * @returns Whether it moved.
 */
export function moveClipTo(clipId: string, trackId: string, startBar: number): boolean {
  const store = projectStore.getState();
  const project = store.project;
  const clip = project?.clips.find(c => c.id === clipId);
  if (!project || !clip) return false;
  if (clip.trackId === trackId && clip.startBar === startBar) return false;
  if (!canPlaceClip(project.clips, project.phrases, { ...clip, trackId, startBar })) return false;
  store.moveClip(clipId, trackId, startBar);
  selectionStore.getState().selectTrack(trackId);
  return true;
}

/** Give a block's phrase a length in bars, as one undo step. Never below one bar. */
export function setClipLength(clipId: string, bars: number): void {
  const store = projectStore.getState();
  const project = store.project;
  const clip = project?.clips.find(c => c.id === clipId);
  if (!project || !clip) return;
  const length = clipEndBar(clip, project.phrases) - clip.startBar;
  const next = Math.max(1, Math.round(bars));
  if (next !== length) store.setPhraseLength(clip.phraseId, next);
}

/**
 * Label a stretch of the song, as one undo step.
 *
 * @returns The new section's id, or null when nothing was added.
 */
export function newSectionAt(startBeat: number, endBeat: number): string | null {
  return projectStore.getState().addSection(startBeat, endBeat);
}

/** Move or resize a section, as one undo step; a range it already has changes nothing. */
export function setSectionSpan(sectionId: string, startBeat: number, endBeat: number): void {
  const store = projectStore.getState();
  const section = store.project?.sections?.find(s => s.id === sectionId);
  if (!section || (section.startBeat === startBeat && section.endBeat === endBeat)) return;
  store.setSectionRange(sectionId, startBeat, endBeat);
}
