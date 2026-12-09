import { useCallback, useEffect, useMemo, useState } from 'react';
import { projectStore } from '@/store/projectStore';
import { selectionStore } from '@/store/selectionStore';
import { editorStore } from '@/store/editorStore';
import { useUndoRedoState } from '@/context/undoRedoContext';
import { useFileIOState } from '@/context/fileIOContext';
import { phraseById } from '@/engine/phrases';
import { midiToNoteLabel } from '@/engine/chords';
import { auditionSegment } from '@/engine/audition';
import { projectScale, segmentScale } from '@/engine/scales';
import { getBarBeats, getBarStartBeat, laneOf, trackLaneCount } from '@/engine/timeline';
import {
  barSpanBeats,
  beatsToBarSpan,
  blockPitches,
  blockRootPitch,
  degreePitch,
  laneCountOf,
  laneRow,
  melodyRowPitches,
  nextLoopBars,
  padCount,
  placedSegments,
  rowEnd,
  STEP_LENGTHS,
  type PlacedSegment,
} from '@/engine/mobileEdit';
import type { InstrumentPool } from '@/engine/instrumentPool';
import type { ChordSegment } from '@/types/music';
import { trackColorAt } from '@/utils/constants';
import { addLane, editClip, melodyNote, openTrackPhrase, removeLane, repitchNote, showSong, writeNote } from './mobileActions';
import { MobileArrangement } from './MobileArrangement';
import { BlockOptions } from './BlockOptions';
import { MobileTimeline, type RulerBar } from './MobileTimeline';
import { MobileInputStrip } from './MobileInputStrip';
import { MobileTrackDrawer } from './MobileTrackDrawer';
import { MobileMenus, type OpenMenu } from './MobileMenus';
import { ProjectList } from './ProjectList';
import { libraryAvailable } from '@/engine/projectLibrary';
import { useLibraryAutoSave } from '@/hooks/useLibraryAutoSave';
import { projectFileStore } from '@/store/projectFileStore';
import { Icon } from './icons';

interface MobileShellProps {
  isPlaying: boolean;
  isPaused: boolean;
  isLoading: boolean;
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
  /** The playhead: in the open phrase's own beats, or in song beats on the song screen. */
  playheadBeat: number;
  ensureAudio: () => Promise<InstrumentPool>;
}

/** The block selected on the roll, by id. */
type Selection = { id: string } | null;

/** What fills the screen: one instrument's phrase, or the whole song as rows of phrases. */
type Screen = 'phrase' | 'song';

const STEP_LABELS: Record<number, string> = { 0.5: '⅛', 1: '¼', 2: '½', 4: '1' };
const PIXELS_PER_BEAT = 42;
const DEFAULT_TS = { beatsPerMeasure: 4, beatUnit: 4 };

const iconButton =
  'w-11 h-11 shrink-0 rounded-xl bg-slate-800 text-slate-200 flex items-center justify-center active:bg-slate-700 disabled:text-slate-600';

/**
 * The phone editor: one instrument's phrase at a time, written with taps.
 *
 * Shares everything below the screen with the desktop editor — the project, its
 * phrases, undo, playback, auto-save — and edits the same data: the lanes written
 * here are the instrument's sub-lanes there, and a note given tones here is a chord
 * there.
 */
export function MobileShell({
  isPlaying,
  isPaused,
  isLoading,
  onPlay,
  onPause,
  onStop,
  playheadBeat,
  ensureAudio,
}: MobileShellProps) {
  const project = projectStore(s => s.project);
  const editingPhraseId = projectStore(s => s.editingPhraseId);
  const setKey = projectStore(s => s.setKey);
  const setBpm = projectStore(s => s.setBpm);
  const selectedTrackId = selectionStore(s => s.selectedTrackId);
  const scale = editorStore(s => s.paletteScale);
  const setPaletteScale = editorStore(s => s.setPaletteScale);
  const phraseLoop = editorStore(s => s.phraseLoop);
  const setPhraseLoop = editorStore(s => s.setPhraseLoop);
  const undoRedo = useUndoRedoState();
  const fileIO = useFileIOState();
  // On the phone app every project is a file in its library, saved as it changes; in
  // a browser there is no library, and the project menu keeps the desktop's Save.
  const [library] = useState(libraryAvailable);
  const { flush } = useLibraryAutoSave(fileIO, library);
  const hasFile = projectFileStore(s => s.ref !== null);

  const [selection, setSelection] = useState<Selection>(null);
  const [lane, setLane] = useState(0);
  /** A lane waiting on "delete it and its notes?", with how many notes that is. */
  const [confirmRemove, setConfirmRemove] = useState<{ lane: number; count: number } | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [step, setStep] = useState<number>(1);
  const [listen, setListen] = useState(false);
  const [padOctave, setPadOctave] = useState(4);
  const [menu, setMenu] = useState<OpenMenu>(null);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>('phrase');

  // The phone always has a phrase open: the selected instrument's own.
  const track = project?.tracks.find(t => t.id === selectedTrackId) ?? project?.tracks[0] ?? null;
  const trackId = track?.id ?? null;
  // Another instrument starts writing in its first lane.
  useEffect(() => {
    setLane(0);
    setConfirmRemove(null);
  }, [trackId]);
  // Only on the phrase screen: the song screen closes the phrase on purpose, so that
  // Play plays the song, and reopening one here would take that straight back.
  useEffect(() => {
    if (!trackId || screen !== 'phrase') return;
    const state = projectStore.getState();
    const clipTrack = state.project?.clips.find(c => c.id === state.editingClipId)?.trackId;
    if (state.editingPhraseId && clipTrack === trackId) return;
    openTrackPhrase(trackId);
  }, [trackId, editingPhraseId, screen]);

  // A project opened while the song is showing opens on its song too.
  const projectId = project?.id;
  useEffect(() => {
    if (screen === 'song') showSong();
  }, [projectId, screen]);

  const phrase = project && editingPhraseId ? phraseById(project.phrases, editingPhraseId) : null;
  const ts = project?.timeSignature ?? DEFAULT_TS;

  const placed = useMemo(() => (phrase ? placedSegments(phrase, ts) : []), [phrase, ts]);
  const laneCount = laneCountOf(placed, track ? trackLaneCount(track) : 1);
  // An undo can take away the lane being written in; fall back to the last one left.
  const activeLane = Math.min(lane, laneCount - 1);
  const laneBlocks = useMemo(() => laneRow(placed, activeLane), [placed, activeLane]);
  const bars: RulerBar[] = useMemo(
    () =>
      phrase
        ? phrase.bars.map((bar, index) => ({
            start: getBarStartBeat(phrase.bars, index, ts),
            beats: getBarBeats(bar, ts),
          }))
        : [],
    [phrase, ts]
  );

  // The repeat, as the bars it covers: what the ruler taps read and write.
  const loopSpan = phraseLoop ? beatsToBarSpan(bars, phraseLoop.start, phraseLoop.end) : null;

  const selected = selection ? (placed.find(p => p.segment.id === selection.id) ?? null) : null;
  const cursorBeat = cursor ?? rowEnd(laneBlocks);

  const color = track ? (track.color ?? trackColorAt(project?.tracks.indexOf(track) ?? 0)) : '#60a5fa';

  /** Sound a block on the current instrument for a moment, starting audio if needed. */
  const audition = useCallback(
    (segment: ChordSegment, beats: number) => {
      if (!trackId || !project) return;
      const bpm = project.bpm;
      void ensureAudio().then(pool => {
        const release = auditionSegment(pool.get(trackId), segment, segmentScale(segment, scale), ts);
        window.setTimeout(release, Math.min(1.2, (Math.max(0.5, beats) * 60) / bpm) * 1000);
      });
    },
    [ensureAudio, trackId, project, scale, ts]
  );

  /** The pitches a block draws, one bar each. */
  const pitchesOf = useCallback((segment: ChordSegment) => blockPitches(segment, scale), [scale]);

  const selectedRoot = selected ? blockRootPitch(selected.segment, scale) : null;
  const pads = Array.from({ length: padCount(scale) }, (_, degree) => {
    const pitch = degreePitch(scale, degree, padOctave);
    return {
      degree: degree + 1,
      pitch,
      label: midiToNoteLabel(pitch),
      current: selectedRoot === pitch,
    };
  });

  const rowPitches = useMemo(
    () => melodyRowPitches(scale, placed.flatMap(p => pitchesOf(p.segment)), padOctave),
    [scale, placed, padOctave, pitchesOf]
  );

  if (!project || !track || !trackId) return null;

  // ── Gestures ────────────────────────────────────────────────────────────────

  const handlePad = (index: number) => {
    const pitch = pads[index].pitch;
    const note = melodyNote(pitch, step, scale, activeLane);
    audition(note, step);
    if (listen) return;
    if (selected) {
      repitchNote(trackId, selected, pitch, scale);
      return;
    }
    writeNote(trackId, cursorBeat, note);
    setCursor(cursorBeat + step);
  };

  const handleTap = (block: PlacedSegment | null, beat: number) => {
    if (block) {
      setSelection(selection?.id === block.segment.id ? null : { id: block.segment.id });
      // Picking a block in another lane goes to work in that lane.
      if (laneOf(block.segment) !== activeLane) {
        setLane(laneOf(block.segment));
        setCursor(null);
      }
      audition(block.segment, block.segment.duration);
      return;
    }
    // An empty spot moves the cursor there, on the step grid.
    setSelection(null);
    setCursor(Math.max(0, Math.floor(beat / step) * step));
  };

  const switchLane = (next: number) => {
    setSelection(null);
    setCursor(null);
    setConfirmRemove(null);
    setLane(next);
  };

  /** Remove a lane and go on writing in the one below it. */
  const removeLaneNow = (target: number) => {
    removeLane(trackId, target);
    switchLane(Math.max(0, target - 1));
  };

  // An empty lane goes at once; one with notes in it asks first.
  const handleRemoveLane = () => {
    if (laneBlocks.length === 0) removeLaneNow(activeLane);
    else setConfirmRemove({ lane: activeLane, count: laneBlocks.length });
  };

  /** Tap a bar number: repeat that bar, stretch the repeat out to it, or clear it. */
  const handleRulerTap = (barIndex: number) => {
    const next = nextLoopBars(loopSpan, barIndex);
    const beats = next ? barSpanBeats(bars, next) : null;
    setPhraseLoop(beats?.start ?? null, beats?.end ?? null);
  };

  const goToScreen = (next: Screen) => {
    setSelection(null);
    setCursor(null);
    setConfirmRemove(null);
    if (next === 'song') showSong();
    setScreen(next);
  };

  /** Open one block of the song in the phrase editor. */
  const handleEditClip = (clipId: string) => {
    setSelection(null);
    setCursor(null);
    if (editClip(clipId)) setScreen('phrase');
  };

  const nextNoteStart = selected
    ? (laneRow(placed, laneOf(selected.segment)).find(p => p.start > selected.start)?.start ?? null)
    : null;

  const keyValue = `${project.key}:${project.keyMode}`;
  const keyOptions = (['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const).flatMap(root => [
    { value: `${root}:major`, label: `${root} major` },
    { value: `${root}:minor`, label: `${root} minor` },
  ]);

  // In the library the save follows every edit by a second, so "unsaved" would only
  // ever flash; a project with no file yet has not been touched, and says nothing.
  const status = library
    ? hasFile
      ? fileIO.isDirty
        ? 'Saving…'
        : 'Saved'
      : ''
    : fileIO.isDirty
      ? 'Unsaved'
      : fileIO.lastSavedAt
        ? 'Saved'
        : '';
  const statusColour = !library && fileIO.isDirty ? 'text-amber-300' : library && fileIO.isDirty ? 'text-slate-400' : 'text-green-300';

  return (
    <div className="h-dvh w-screen flex flex-col gap-1.5 p-2 bg-slate-900 text-slate-200 overflow-hidden select-none relative">
      <header className="h-12 shrink-0 flex items-center gap-2">
        <button type="button" className={iconButton} aria-label="Projects" onClick={() => setMenu('projects')}>
          <Icon name="menu" />
        </button>
        <div className="w-28 min-w-0 flex flex-col justify-center">
          <div className="text-[15px] font-bold truncate">{library ? project.name : (fileIO.currentFileName ?? project.name)}</div>
          <div className={`text-[11px] ${statusColour}`}>{status}</div>
        </div>
        <div role="group" aria-label="Screen" className="h-11 shrink-0 flex rounded-xl bg-slate-800 p-1 gap-1">
          {(['song', 'phrase'] as const).map(option => (
            <button
              key={option}
              type="button"
              aria-pressed={screen === option}
              onClick={() => screen !== option && goToScreen(option)}
              className={`px-3 rounded-lg text-sm font-semibold ${screen === option ? 'bg-indigo-600 text-white' : 'text-slate-300'}`}
            >
              {option === 'song' ? 'Song' : 'Phrase'}
            </button>
          ))}
        </div>
        {screen === 'phrase' && (
          <button
            type="button"
            className="h-11 min-w-0 shrink rounded-xl bg-slate-800 px-3 flex items-center gap-1.5 text-sm font-semibold active:bg-slate-700"
            aria-label="Choose instrument"
            onClick={() => setMenu('tracks')}
          >
            <span className="w-2.5 h-2.5 shrink-0 rounded-full" style={{ background: color }} />
            <span className="min-w-0 flex flex-col items-start leading-tight">
              <span className="max-w-24 truncate">{track.name}</span>
              {phrase && <span className="max-w-24 truncate text-[11px] font-normal text-slate-400">{phrase.name}</span>}
            </span>
            <Icon name="chevron" className="shrink-0 text-slate-400" />
          </button>
        )}
        {screen === 'phrase' && loopSpan && (
          <span className="h-11 shrink-0 rounded-xl bg-amber-500/20 border border-amber-500/60 px-2.5 flex items-center gap-1.5 text-sm font-semibold text-amber-100" data-testid="phrase-loop">
            <Icon name="repeat" size={16} />
            {loopSpan.first === loopSpan.last ? `Bar ${loopSpan.first + 1}` : `Bars ${loopSpan.first + 1}–${loopSpan.last + 1}`}
            <button type="button" aria-label="Repeat whole phrase" className="-mr-1 p-1 text-amber-200" onClick={() => setPhraseLoop(null, null)}>
              <Icon name="close" size={16} />
            </button>
          </span>
        )}
        <div className="flex-1" />
        <button
          type="button"
          className={`${iconButton} ${isPlaying ? 'bg-indigo-600' : ''}`}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          disabled={isLoading}
          onClick={isPlaying ? onPause : onPlay}
        >
          <Icon name={isPlaying ? 'pause' : 'play'} />
        </button>
        <button type="button" className={iconButton} aria-label="Stop" onClick={onStop} disabled={!isPlaying && !isPaused}>
          <Icon name="stop" />
        </button>
        <label className="relative h-11 shrink-0 rounded-xl bg-slate-800 px-3 flex items-center gap-1 font-mono text-sm">
          {project.bpm}
          <span className="font-sans text-[11px] text-slate-400">BPM</span>
          <select
            aria-label="Tempo"
            className="absolute inset-0 opacity-0"
            value={project.bpm}
            onChange={e => setBpm(Number(e.target.value))}
          >
            {Array.from({ length: 201 }, (_, i) => 40 + i).map(bpm => (
              <option key={bpm} value={bpm}>
                {bpm} BPM
              </option>
            ))}
          </select>
        </label>
        <label className="relative h-11 shrink-0 rounded-xl bg-slate-800 px-3 flex items-center text-sm font-semibold">
          {project.key} {project.keyMode}
          <select
            aria-label="Key"
            className="absolute inset-0 opacity-0"
            value={keyValue}
            onChange={e => {
              const [root, mode] = e.target.value.split(':') as [typeof project.key, 'major' | 'minor'];
              setKey(root, mode);
              setPaletteScale(projectScale(root, mode));
            }}
          >
            {keyOptions.map(option => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className={iconButton} aria-label="Undo" disabled={!undoRedo.canUndo} onClick={undoRedo.undo}>
          <Icon name="undo" />
        </button>
        <button type="button" className={iconButton} aria-label="Redo" disabled={!undoRedo.canRedo} onClick={undoRedo.redo}>
          <Icon name="redo" />
        </button>
        <button type="button" className={iconButton} aria-label="More" onClick={() => setMenu('more')}>
          <Icon name="more" />
        </button>
      </header>

      {fileIO.recovery && (
        <div className="shrink-0 flex items-center gap-3 rounded-xl bg-amber-900/60 px-3 py-1.5 text-sm">
          <span className="flex-1">Unsaved work from {fileIO.recovery.savedAt.toLocaleString()} can be recovered.</span>
          <button type="button" className="h-10 px-3 rounded-lg bg-amber-500 text-slate-950 font-semibold" onClick={fileIO.acceptRecovery}>
            Recover
          </button>
          <button type="button" className="h-10 px-3 rounded-lg bg-slate-800 font-semibold" onClick={fileIO.discardRecovery}>
            Discard
          </button>
        </div>
      )}

      {confirmRemove && (
        <div role="alertdialog" aria-label="Remove lane" className="shrink-0 flex items-center gap-3 rounded-xl bg-rose-900/60 px-3 py-1.5 text-sm">
          <span className="flex-1">
            Delete Lane {confirmRemove.lane + 1} and its {confirmRemove.count} {confirmRemove.count === 1 ? 'note' : 'notes'}?
          </span>
          <button
            type="button"
            className="h-10 px-3 rounded-lg bg-rose-600 font-semibold active:bg-rose-700"
            onClick={() => removeLaneNow(confirmRemove.lane)}
          >
            Delete
          </button>
          <button type="button" className="h-10 px-3 rounded-lg bg-slate-800 font-semibold" onClick={() => setConfirmRemove(null)}>
            Cancel
          </button>
        </div>
      )}

      {screen === 'song' ? (
        <MobileArrangement playheadBeat={isPlaying || isPaused ? Math.max(0, playheadBeat) : null} onEdit={handleEditClip} />
      ) : (
        <>
          <div className="relative flex-1 min-h-0 flex">
            <MobileTimeline
              bars={bars}
              blocks={placed}
              activeLane={activeLane}
              rowPitches={rowPitches}
              pitchesOf={pitchesOf}
              noteColor={color}
              selectedId={selection?.id ?? null}
              cursorBeat={selected ? null : cursorBeat}
              playheadBeat={isPlaying || isPaused ? Math.max(0, playheadBeat) : null}
              pixelsPerBeat={PIXELS_PER_BEAT}
              // Under the block toolbar, so a chord's top notes stay in sight while it is edited.
              topInset={selected ? 48 : 0}
              onTap={handleTap}
              loopBeats={phraseLoop}
              onRulerTap={handleRulerTap}
            />

            {selected && (
              <BlockOptions
                key={selected.segment.id}
                trackId={trackId}
                target={selected}
                scale={scale}
                bpm={project.bpm}
                nextStart={nextNoteStart}
                onDone={() => setSelection(null)}
              />
            )}
          </div>

          <MobileInputStrip
            lane={activeLane}
            laneCount={laneCount}
            onLane={switchLane}
            onAddLane={() => {
              const added = addLane(trackId);
              if (added !== null) switchLane(added);
            }}
            onRemoveLane={handleRemoveLane}
            laneColor={color}
            pads={pads}
            onPad={handlePad}
            onRest={() => {
              setSelection(null);
              setCursor(cursorBeat + step);
            }}
            onOctave={direction => setPadOctave(o => Math.min(7, Math.max(1, o + direction)))}
            stepLabel={STEP_LABELS[step] ?? String(step)}
            onCycleStep={() => setStep(s => STEP_LENGTHS[(STEP_LENGTHS.indexOf(s as (typeof STEP_LENGTHS)[number]) + 1) % STEP_LENGTHS.length])}
            listen={listen}
            onToggleListen={() => setListen(l => !l)}
          />
        </>
      )}

      {menu === 'tracks' && (
        <MobileTrackDrawer
          currentTrackId={trackId}
          onPick={id => {
            setSelection(null);
            setCursor(null);
            openTrackPhrase(id);
            setMenu(null);
          }}
          onClose={() => setMenu(null)}
        />
      )}
      {menu === 'projects' && library ? (
        <ProjectList
          flush={flush}
          onClose={() => {
            // Whatever was selected belonged to the project on screen before.
            setSelection(null);
            setCursor(null);
            setLane(0);
            setConfirmRemove(null);
            setMenu(null);
          }}
        />
      ) : (
        (menu === 'projects' || menu === 'more') && <MobileMenus open={menu} library={library} onClose={() => setMenu(null)} onError={setMenuError} />
      )}

      {(fileIO.error ?? menuError) && (
        <div role="alert" className="absolute bottom-28 left-1/2 -translate-x-1/2 max-w-lg flex items-center gap-3 rounded-xl bg-rose-900 px-4 py-2 text-sm shadow-2xl">
          <span className="flex-1">{fileIO.error ?? menuError}</span>
          <button
            type="button"
            className="h-10 px-3 rounded-lg bg-slate-800 font-semibold"
            onClick={() => {
              fileIO.clearError();
              setMenuError(null);
            }}
          >
            OK
          </button>
        </div>
      )}
    </div>
  );
}
