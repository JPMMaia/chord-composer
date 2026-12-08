import { useCallback, useEffect, useMemo, useState } from 'react';
import { projectStore } from '@/store/projectStore';
import { selectionStore } from '@/store/selectionStore';
import { editorStore } from '@/store/editorStore';
import { useUndoRedoState } from '@/context/undoRedoContext';
import { useFileIOState } from '@/context/fileIOContext';
import { phraseById } from '@/engine/phrases';
import { getPaletteItems, nameSegment, paletteItemToSegment } from '@/engine/palette';
import { degreeOfSegment, midiToNoteLabel } from '@/engine/chords';
import { auditionSegment } from '@/engine/audition';
import { projectScale, segmentScale } from '@/engine/scales';
import { getBarBeats, getBarStartBeat } from '@/engine/timeline';
import {
  chordRow,
  degreeFill,
  degreePitch,
  melodyRow,
  melodyRowPitches,
  padCount,
  placedSegments,
  rowEnd,
  STEP_LENGTHS,
  type PlacedSegment,
} from '@/engine/mobileEdit';
import type { InstrumentPool } from '@/engine/instrumentPool';
import type { ChordSegment } from '@/types/music';
import { trackColorAt } from '@/utils/constants';
import {
  appendChord,
  deleteChord,
  deleteNote,
  duplicateChord,
  invertChord,
  melodyNote,
  openTrackPhrase,
  replaceChord,
  repitchNote,
  resizeNote,
  shiftChordOctave,
  writeNote,
} from './mobileActions';
import { MobileTimeline, type ChordFace, type RulerBar } from './MobileTimeline';
import { MobileInputStrip, type InputTab } from './MobileInputStrip';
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
  /** The playhead in the open phrase's own beats. */
  playheadBeat: number;
  ensureAudio: () => Promise<InstrumentPool>;
}

/** What is selected on the timeline: one chord or one melody note. */
type Selection = { kind: 'chord' | 'note'; id: string } | null;

const STEP_LABELS: Record<number, string> = { 0.5: '⅛', 1: '¼', 2: '½', 4: '1' };
const PIXELS_PER_BEAT = 42;
const DEFAULT_TS = { beatsPerMeasure: 4, beatUnit: 4 };

const iconButton =
  'w-11 h-11 shrink-0 rounded-xl bg-slate-800 text-slate-200 flex items-center justify-center active:bg-slate-700 disabled:text-slate-600';
const toolButton =
  'h-10 px-2.5 rounded-lg text-[13px] font-semibold flex items-center gap-1.5 active:bg-slate-700';

/**
 * The phone editor: one instrument's phrase at a time, written with taps.
 *
 * Shares everything below the screen with the desktop editor — the project, its
 * phrases, undo, playback, auto-save — and edits the same data, so a song begun on
 * the phone opens on the desktop as chords in one lane and a melody in the next.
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
  const undoRedo = useUndoRedoState();
  const fileIO = useFileIOState();
  // On the phone app every project is a file in its library, saved as it changes; in
  // a browser there is no library, and the project menu keeps the desktop's Save.
  const [library] = useState(libraryAvailable);
  const { flush } = useLibraryAutoSave(fileIO, library);
  const hasFile = projectFileStore(s => s.ref !== null);

  const [tab, setTab] = useState<InputTab>('chords');
  const [selection, setSelection] = useState<Selection>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [step, setStep] = useState<number>(1);
  const [listen, setListen] = useState(false);
  const [padOctave, setPadOctave] = useState(4);
  const [menu, setMenu] = useState<OpenMenu>(null);
  const [menuError, setMenuError] = useState<string | null>(null);

  // The phone always has a phrase open: the selected instrument's own.
  const track = project?.tracks.find(t => t.id === selectedTrackId) ?? project?.tracks[0] ?? null;
  const trackId = track?.id ?? null;
  useEffect(() => {
    if (!trackId) return;
    const state = projectStore.getState();
    const clipTrack = state.project?.clips.find(c => c.id === state.editingClipId)?.trackId;
    if (state.editingPhraseId && clipTrack === trackId) return;
    openTrackPhrase(trackId);
  }, [trackId, editingPhraseId]);

  const phrase = project && editingPhraseId ? phraseById(project.phrases, editingPhraseId) : null;
  const ts = project?.timeSignature ?? DEFAULT_TS;

  const placed = useMemo(() => (phrase ? placedSegments(phrase, ts) : []), [phrase, ts]);
  const chords = useMemo(() => chordRow(placed), [placed]);
  const notes = useMemo(() => melodyRow(placed), [placed]);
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

  const selectedChord = selection?.kind === 'chord' ? (chords.find(c => c.segment.id === selection.id) ?? null) : null;
  const selectedNote = selection?.kind === 'note' ? (notes.find(n => n.segment.id === selection.id) ?? null) : null;
  const melodyEnd = rowEnd(notes);
  const cursorBeat = cursor ?? melodyEnd;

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

  const faceOf = useCallback(
    (chord: PlacedSegment): ChordFace => {
      const own = segmentScale(chord.segment, scale);
      const { chordSymbol, romanNumeral } = nameSegment(chord.segment, own);
      const bits: string[] = [];
      if (chord.segment.inversion) bits.push(`inv ${chord.segment.inversion}`);
      if ((chord.segment.octave ?? 4) !== 4) bits.push(`oct ${chord.segment.octave}`);
      return {
        numeral: romanNumeral,
        symbol: chordSymbol,
        badge: bits.join(' · '),
        fill: degreeFill(degreeOfSegment(chord.segment, own)),
      };
    },
    [scale]
  );

  const paletteItems = useMemo(() => getPaletteItems(scale, 3, 4), [scale]);
  const selectedDegree = selectedChord ? degreeOfSegment(selectedChord.segment, segmentScale(selectedChord.segment, scale)) : null;
  const chordKeys = paletteItems.map((item, index) => ({
    numeral: item.degreeLabel,
    symbol: item.label,
    fill: degreeFill(index),
    current: selectedDegree === index,
  }));

  const pads = Array.from({ length: padCount(scale) }, (_, degree) => {
    const pitch = degreePitch(scale, degree, padOctave);
    return {
      degree: degree + 1,
      pitch,
      label: midiToNoteLabel(pitch),
      current: selectedNote?.segment.pitch === pitch,
    };
  });

  const rowPitches = useMemo(
    () => melodyRowPitches(scale, notes.map(n => n.segment.pitch ?? 60), padOctave),
    [scale, notes, padOctave]
  );

  if (!project || !track || !trackId) return null;

  // ── Gestures ────────────────────────────────────────────────────────────────

  const handleChord = (index: number) => {
    const item = paletteItems[index];
    // Heard as it will play: a replaced chord keeps the voicing of the one it replaces.
    const fresh = paletteItemToSegment(item, 1, scale);
    const preview: ChordSegment = selectedChord
      ? { ...selectedChord.segment, root: fresh.root, quality: fresh.quality, tones: fresh.tones, scale, alter: undefined }
      : fresh;
    if (selectedChord) replaceChord(trackId, selectedChord, item, scale);
    else appendChord(trackId, item, scale);
    audition(preview, 1);
  };

  const handlePad = (index: number) => {
    const pitch = pads[index].pitch;
    const note = melodyNote(pitch, step, scale);
    audition(note, step);
    if (listen) return;
    if (selectedNote) {
      repitchNote(trackId, selectedNote, pitch, scale);
      return;
    }
    writeNote(trackId, cursorBeat, note);
    setCursor(cursorBeat + step);
  };

  const handleTapMelody = (note: PlacedSegment | null, beat: number) => {
    if (note) {
      setSelection(selection?.id === note.segment.id ? null : { kind: 'note', id: note.segment.id });
      setTab('melody');
      audition(note.segment, note.segment.duration);
      return;
    }
    // An empty spot moves the cursor there, on the step grid.
    setSelection(null);
    setCursor(Math.max(0, Math.floor(beat / step) * step));
    setTab('melody');
  };

  const handlePickChord = (chord: PlacedSegment | null) => {
    setSelection(chord ? { kind: 'chord', id: chord.segment.id } : null);
    if (chord) {
      setTab('chords');
      audition(chord.segment, 1);
    }
  };

  const nextNoteStart = selectedNote
    ? (notes.find(n => n.start > selectedNote.start && (n.segment.lane ?? 0) === (selectedNote.segment.lane ?? 0))?.start ?? null)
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
        <button
          type="button"
          className="h-11 shrink-0 rounded-xl bg-slate-800 px-3 flex items-center gap-1.5 text-sm font-semibold active:bg-slate-700"
          aria-label="Choose instrument"
          onClick={() => setMenu('tracks')}
        >
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: color }} />
          <span className="max-w-24 truncate">{track.name}</span>
          <Icon name="chevron" className="text-slate-400" />
        </button>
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

      <div className="relative flex-1 min-h-0 flex">
        <MobileTimeline
          bars={bars}
          chords={chords}
          notes={notes}
          rowPitches={rowPitches}
          faceOf={faceOf}
          noteColor={color}
          selectedId={selection?.id ?? null}
          cursorBeat={tab === 'melody' && !selectedNote ? cursorBeat : null}
          playheadBeat={isPlaying || isPaused ? Math.max(0, playheadBeat) : null}
          pixelsPerBeat={PIXELS_PER_BEAT}
          onPickChord={handlePickChord}
          onTapMelody={handleTapMelody}
        />

        {selectedChord && (
          // Along the bottom, over the melody's low rows rather than the chords: the
          // chords beside the selected one are what the next tap is weighed against.
          <div role="toolbar" aria-label="Chord actions" className="absolute bottom-1.5 right-2 h-11 flex items-center gap-0.5 px-1 rounded-xl bg-slate-800 border border-slate-700 shadow-2xl">
            <span className="text-[13px] font-bold px-2">{faceOf(selectedChord).numeral} · {faceOf(selectedChord).symbol}</span>
            <button type="button" className={toolButton} onClick={() => invertChord(trackId, selectedChord)}>
              <Icon name="invert" size={16} />Invert
            </button>
            <button type="button" className={toolButton} aria-label="Octave down" onClick={() => shiftChordOctave(trackId, selectedChord, -1)}>
              Oct −
            </button>
            <button type="button" className={toolButton} aria-label="Octave up" onClick={() => shiftChordOctave(trackId, selectedChord, 1)}>
              Oct +
            </button>
            <button
              type="button"
              className={toolButton}
              onClick={() => {
                const copy = duplicateChord(trackId, selectedChord);
                if (copy) setSelection({ kind: 'chord', id: copy });
              }}
            >
              <Icon name="copy" size={16} />Duplicate
            </button>
            <button
              type="button"
              className={`${toolButton} text-rose-300`}
              onClick={() => {
                deleteChord(selectedChord);
                setSelection(null);
              }}
            >
              <Icon name="trash" size={16} />Delete
            </button>
            <button type="button" className={`${toolButton} w-10 justify-center px-0`} aria-label="Done" onClick={() => setSelection(null)}>
              <Icon name="check" size={16} />
            </button>
          </div>
        )}

        {selectedNote && (
          <div role="toolbar" aria-label="Note actions" className="absolute top-1 right-2 h-11 flex items-center gap-0.5 px-1 rounded-xl bg-slate-800 border border-slate-700 shadow-2xl">
            <span className="text-[13px] font-bold px-2">Note · {midiToNoteLabel(selectedNote.segment.pitch ?? 60)}</span>
            <button type="button" className={toolButton} onClick={() => resizeNote(trackId, selectedNote, 0.5, nextNoteStart)}>
              Shorter
            </button>
            <button type="button" className={toolButton} onClick={() => resizeNote(trackId, selectedNote, 2, nextNoteStart)}>
              Longer
            </button>
            <button
              type="button"
              className={`${toolButton} text-rose-300`}
              onClick={() => {
                deleteNote(selectedNote);
                setSelection(null);
              }}
            >
              <Icon name="trash" size={16} />Delete
            </button>
            <button type="button" className={`${toolButton} w-10 justify-center px-0`} aria-label="Done" onClick={() => setSelection(null)}>
              <Icon name="check" size={16} />
            </button>
          </div>
        )}
      </div>

      <MobileInputStrip
        tab={tab}
        onTab={next => {
          setTab(next);
          if (next === 'chords' && selection?.kind === 'note') setSelection(null);
          if (next === 'melody' && selection?.kind === 'chord') setSelection(null);
        }}
        chordKeys={chordKeys}
        replacingChord={selectedChord !== null}
        onChord={handleChord}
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
