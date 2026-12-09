import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { projectStore } from '@/store/projectStore';
import { selectionStore } from '@/store/selectionStore';
import { canPlaceClip, clipAt, clipBeats, clipEndBar, clipStartBeat, phraseById } from '@/engine/phrases';
import { SECTION_COLORS, sectionColorAt } from '@/engine/sections';
import { barRangeLabel } from '@/engine/timeline';
import { barSpanBeats, beatsToBarSpan, nextLoopBars, rulerBarAt } from '@/engine/mobileEdit';
import {
  barsToBeats,
  canNudge,
  clampedBarAt,
  freeRunAt,
  freeSectionSpan,
  isLinked,
  moveTarget,
  resizeTarget,
  sectionBars,
  sectionDragTarget,
  songRulerBars,
  type SectionGrip,
} from '@/engine/mobileArrange';
import type { RulerBar } from '@/engine/mobileEdit';
import { trackColorAt } from '@/utils/constants';
import type { Section } from '@/types/music';
import {
  asOneStep,
  moveClipTo,
  newPhraseAt,
  newSectionAt,
  nudgeClip,
  placePhraseAt,
  repeatClip,
  resizeClip,
  setClipLength,
  setSectionSpan,
} from './mobileActions';
import { useLongPressDrag, type DragSession } from './useLongPressDrag';
import { toggleClass } from './styles';
import { Icon } from './icons';

interface MobileArrangementProps {
  /** The playhead in song beats, or null when nothing is playing. */
  playheadBeat: number | null;
  /** Open a block in the phrase editor. */
  onEdit: (clipId: string) => void;
}

type Selected =
  | { kind: 'clip'; id: string }
  | { kind: 'cell'; trackId: string; bar: number }
  /** `rename` opens the name field at once, as a section just drawn wants. */
  | { kind: 'section'; id: string; rename?: boolean }
  | null;

/** What a drag in progress would do, drawn as a ghost until the finger lifts. */
type DragPreview =
  | { kind: 'move'; clipId: string; trackId: string; startBar: number; length: number; ok: boolean }
  | { kind: 'resize'; clipId: string; trackId: string; startBar: number; length: number }
  | { kind: 'section'; sectionId: string; first: number; end: number };

const PIXELS_PER_BEAT = 14;
const NAME_PX = 104;
const ROW_PX = 56;
const BAND_PX = 30;
const RULER_PX = 32;
const HEADER_PX = BAND_PX + RULER_PX;
/** How close to a block's right edge, in px, a hold grabs the edge rather than the block. */
const CLIP_GRIP_PX = 20;
const SELECTED_CLIP_GRIP_PX = 28;
/** The same for a section's two edges. */
const SECTION_GRIP_PX = 16;
/** Empty bars drawn past the song's end, so a phrase can be started after the last one. */
const TAIL_BARS = 8;

const toolButton =
  'h-10 px-2.5 shrink-0 whitespace-nowrap rounded-lg text-[13px] font-semibold flex items-center gap-1.5 active:bg-slate-700 disabled:opacity-40';
const barClass =
  'h-11 max-w-full overflow-x-auto flex items-center gap-0.5 px-1 rounded-xl bg-slate-800 border border-slate-700 shadow-2xl';

/**
 * The song, as one row of phrase blocks per instrument, in whole bars.
 *
 * A quick swipe scrolls; press and hold picks something up (see `useLongPressDrag`).
 * Held by its body a block carries to any bar on any row; held by its right edge it
 * lengthens or shortens its phrase. A section moves or resizes the same way on the
 * band. A tap picks a block for the toolbar — open it, copy it, link it, nudge it a
 * bar — and an empty bar for a new phrase or one from the library.
 *
 * The ruler and the section band set the song's play range; Repeat in the bar below
 * decides whether Play goes round it. A tap on empty band starts a new section there.
 */
export function MobileArrangement({ playheadBeat, onEdit }: MobileArrangementProps) {
  const project = projectStore(s => s.project);
  const selectedTrackId = selectionStore(s => s.selectedTrackId);
  const [selected, setSelected] = useState<Selected>(null);
  const [placing, setPlacing] = useState(false);
  const [drag, setDrag] = useState<DragPreview | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  /** A finger's position as a song beat and a row index, wherever the grid is scrolled to. */
  const pointAt = (clientX: number, clientY: number) => {
    const rect = contentRef.current?.getBoundingClientRect();
    return {
      beat: (clientX - (rect?.left ?? 0) - NAME_PX) / PIXELS_PER_BEAT,
      row: Math.floor((clientY - (rect?.top ?? 0) - HEADER_PX) / ROW_PX),
    };
  };

  useLongPressDrag(scrollRef, {
    insetLeft: NAME_PX,
    insetTop: HEADER_PX,
    pickUp: (clientX, clientY, target) => {
      const current = projectStore.getState().project;
      if (!current) return null;
      const grid = songRulerBars(current.bars, current.timeSignature, TAIL_BARS);
      const { beat, row } = pointAt(clientX, clientY);
      const x = beat * PIXELS_PER_BEAT;

      const sectionId = target.closest('[data-section]')?.getAttribute('data-section');
      if (sectionId) {
        const section = current.sections?.find(s => s.id === sectionId);
        const inSong = grid.slice(0, current.bars.length);
        if (!section || inSong.length === 0) return null;
        const left = section.startBeat * PIXELS_PER_BEAT;
        const right = section.endBeat * PIXELS_PER_BEAT;
        const grip = Math.min(SECTION_GRIP_PX, (right - left) / 3);
        const mode: SectionGrip = x - left < grip ? 'start' : right - x < grip ? 'end' : 'body';
        return () => sectionDrag(section.id, inSong, mode, sectionBars(inSong, section.startBeat, section.endBeat), clampedBarAt(inSong, beat));
      }

      if (target.closest('[data-song-header]') || !target.closest('[data-testid="song-row"]')) return null;
      const track = current.tracks[row];
      const bar = clampedBarAt(grid, beat);
      const clip = track ? clipAt(current.clips, current.phrases, track.id, bar) : null;
      if (!clip) return null;
      const right = (clipStartBeat(clip, current.bars, current.timeSignature) + clipBeats(clip, current.phrases, current.bars, current.timeSignature)) * PIXELS_PER_BEAT;
      const width = right - clipStartBeat(clip, current.bars, current.timeSignature) * PIXELS_PER_BEAT;
      const zone = Math.min(selectedRef.current === clip.id ? SELECTED_CLIP_GRIP_PX : CLIP_GRIP_PX, width / 3);
      const length = clipEndBar(clip, current.phrases) - clip.startBar;
      if (right - x < zone) return () => clipResize(clip.id, clip.trackId, clip.startBar, length, grid);
      return () => clipMove(clip.id, bar - clip.startBar, length, grid);
    },
  });

  /** Carry a block: the ghost follows the finger in whole bars and rows, and lands on release. */
  const clipMove = (clipId: string, grabOffset: number, length: number, grid: RulerBar[]): DragSession => {
    const current = projectStore.getState().project!;
    const clip = current.clips.find(c => c.id === clipId)!;
    const trackIds = current.tracks.map(t => t.id);
    let latest: DragPreview & { kind: 'move' } = { kind: 'move', clipId, trackId: clip.trackId, startBar: clip.startBar, length, ok: true };
    setPlacing(false);
    setSelected({ kind: 'clip', id: clipId });
    return {
      move: (clientX, clientY) => {
        const { beat, row } = pointAt(clientX, clientY);
        const target = moveTarget(grid, beat, grabOffset, row, trackIds);
        const ok = canPlaceClip(current.clips, current.phrases, { ...clip, ...target });
        latest = { ...latest, ...target, ok };
        setDrag(latest);
      },
      end: () => {
        setDrag(null);
        if (latest.ok) moveClipTo(clipId, latest.trackId, latest.startBar);
      },
      cancel: () => setDrag(null),
    };
  };

  /** Drag a block's right edge: its phrase grows or shrinks by whole bars. */
  const clipResize = (clipId: string, trackId: string, startBar: number, length: number, grid: RulerBar[]): DragSession => {
    let latest: DragPreview & { kind: 'resize' } = { kind: 'resize', clipId, trackId, startBar, length };
    setPlacing(false);
    setSelected({ kind: 'clip', id: clipId });
    return {
      move: clientX => {
        latest = { ...latest, length: resizeTarget(grid, startBar, pointAt(clientX, 0).beat) };
        setDrag(latest);
      },
      end: () => {
        setDrag(null);
        setClipLength(clipId, latest.length);
      },
      cancel: () => setDrag(null),
    };
  };

  /** Move a section, or drag one of its edges, in whole bars of the song. */
  const sectionDrag = (
    sectionId: string,
    grid: RulerBar[],
    grip: SectionGrip,
    from: { first: number; end: number },
    grabBar: number
  ): DragSession => {
    let latest: DragPreview & { kind: 'section' } = { kind: 'section', sectionId, ...from };
    setPlacing(false);
    setSelected({ kind: 'section', id: sectionId });
    return {
      move: clientX => {
        latest = { ...latest, ...sectionDragTarget(grid, grip, from, grabBar, pointAt(clientX, 0).beat) };
        setDrag(latest);
      },
      end: () => {
        setDrag(null);
        const beats = barsToBeats(grid, latest.first, latest.end);
        setSectionSpan(sectionId, beats.start, beats.end);
      },
      cancel: () => setDrag(null),
    };
  };

  // The block a hold would find selected, read when the finger lands.
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selected?.kind === 'clip' ? selected.id : null;

  const ts = project?.timeSignature ?? { beatsPerMeasure: 4, beatUnit: 4 };
  const songBars = project?.bars.length ?? 0;
  const ruler = useMemo(() => (project ? songRulerBars(project.bars, project.timeSignature, TAIL_BARS) : []), [project]);
  const totalBeats = ruler.reduce((sum, bar) => sum + bar.beats, 0);
  const width = totalBeats * PIXELS_PER_BEAT;

  // Follow the playhead, as the phrase roll does.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || playheadBeat === null) return;
    const x = NAME_PX + playheadBeat * PIXELS_PER_BEAT;
    const margin = 48;
    if (x < scroller.scrollLeft + NAME_PX + margin || x > scroller.scrollLeft + scroller.clientWidth - margin) {
      scroller.scrollLeft = Math.max(0, x - NAME_PX - scroller.clientWidth / 3);
    }
  }, [playheadBeat]);

  if (!project) return null;

  const { clips, phrases, tracks } = project;
  const sections = project.sections ?? [];
  const songRuler = ruler.slice(0, songBars);
  const loop =
    project.loopStart !== undefined && project.loopEnd !== undefined ? { start: project.loopStart, end: project.loopEnd } : null;
  const loopSpan = loop ? beatsToBarSpan(songRuler, loop.start, loop.end) : null;

  const selectedClip = selected?.kind === 'clip' ? (clips.find(c => c.id === selected.id) ?? null) : null;
  const selectedSection = selected?.kind === 'section' ? (sections.find(s => s.id === selected.id) ?? null) : null;
  const selectedCell = selected?.kind === 'cell' ? selected : null;
  const ghostBeats = (first: number, end: number) => barsToBeats(ruler, first, end, ts.beatsPerMeasure * (4 / ts.beatUnit));

  const pick = (next: Selected) => {
    setPlacing(false);
    setSelected(next);
  };

  /** Set the song's range, and turn repeat on with it: on the phone that is why a range is drawn. */
  const setRange = (range: { start: number; end: number } | null) => {
    asOneStep(() => {
      const store = projectStore.getState();
      store.setLoopRegion(range?.start ?? null, range?.end ?? null);
      if (range && !store.project?.loopEnabled) projectStore.getState().toggleLoopEnabled();
    });
  };

  const handleRulerTap = (e: ReactMouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const index = rulerBarAt(songRuler, (e.clientX - rect.left) / PIXELS_PER_BEAT);
    if (index < 0) return;
    const next = nextLoopBars(loopSpan, index);
    setRange(next ? barSpanBeats(songRuler, next) : null);
  };

  const handleRowTap = (e: ReactMouseEvent<HTMLDivElement>, trackId: string) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const bar = rulerBarAt(ruler, (e.clientX - rect.left) / PIXELS_PER_BEAT);
    if (bar < 0) return;
    selectionStore.getState().selectTrack(trackId);
    const clip = clipAt(clips, phrases, trackId, bar);
    if (clip) {
      pick(selected?.kind === 'clip' && selected.id === clip.id ? null : { kind: 'clip', id: clip.id });
      return;
    }
    const same = selectedCell && selectedCell.trackId === trackId && selectedCell.bar === bar;
    pick(same ? null : { kind: 'cell', trackId, bar });
  };

  /** A tap on empty band: a new section from that bar, up to the next one, named at once. */
  const handleBandTap = (e: ReactMouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const bar = rulerBarAt(songRuler, (e.clientX - rect.left) / PIXELS_PER_BEAT);
    if (bar < 0) return;
    const span = freeSectionSpan(sections, songRuler, bar);
    if (!span) return;
    const id = newSectionAt(span.start, span.end);
    if (id) pick({ kind: 'section', id, rename: true });
  };

  const handleSectionTap = (section: Section) => {
    setRange({ start: section.startBeat, end: section.endBeat });
    pick({ kind: 'section', id: section.id });
  };

  const xOfBar = (bar: number) => (ruler[bar]?.start ?? totalBeats) * PIXELS_PER_BEAT;

  return (
    <div className="relative flex-1 min-h-0 flex flex-col gap-1.5">
      <div className="relative flex-1 min-h-0 flex bg-slate-950 rounded-2xl overflow-hidden">
        <div
          ref={scrollRef}
          className="flex-1 min-w-0 overflow-auto"
          data-testid="song-grid"
          style={{ WebkitTouchCallout: 'none' }}
        >
          <div ref={contentRef} className="relative" style={{ width: NAME_PX + width }}>
            {/* Section band and ruler, pinned to the top while the rows scroll under them. */}
            <div data-song-header className="sticky top-0 z-10 flex bg-slate-950" style={{ height: HEADER_PX }}>
              <div className="sticky left-0 z-10 shrink-0 bg-slate-950 border-r border-slate-800" style={{ width: NAME_PX }} />
              <div className="relative shrink-0" style={{ width }}>
                <div
                  className="absolute left-0 top-0"
                  style={{ height: BAND_PX, width: songRuler.reduce((sum, bar) => sum + bar.beats, 0) * PIXELS_PER_BEAT }}
                  data-testid="song-band"
                  onClick={handleBandTap}
                >
                  {sections.map((section, index) => {
                    const dragged = drag?.kind === 'section' && drag.sectionId === section.id ? drag : null;
                    const span = dragged ? barsToBeats(songRuler, dragged.first, dragged.end) : { start: section.startBeat, end: section.endBeat };
                    return (
                      <button
                        key={section.id}
                        type="button"
                        data-testid="song-section"
                        data-section={section.id}
                        onClick={e => {
                          e.stopPropagation();
                          handleSectionTap(section);
                        }}
                        className={`absolute top-0.5 bottom-0.5 rounded-md px-2 text-left text-[12px] font-semibold truncate text-slate-950 ${
                          selectedSection?.id === section.id ? 'ring-2 ring-white' : ''
                        } ${dragged ? 'shadow-xl shadow-black/60 z-[1]' : ''}`}
                        style={{
                          left: span.start * PIXELS_PER_BEAT,
                          width: (span.end - span.start) * PIXELS_PER_BEAT - 2,
                          background: section.color ?? sectionColorAt(index),
                        }}
                      >
                        {section.name}
                      </button>
                    );
                  })}
                </div>
                <div
                  className="absolute left-0 right-0 flex font-mono text-[12px] text-slate-400 border-b border-slate-800"
                  style={{ top: BAND_PX, height: RULER_PX }}
                  data-testid="song-ruler"
                  onClick={handleRulerTap}
                >
                  {loop && (
                    <div
                      className="absolute top-1 bottom-1 rounded-md bg-amber-400/30 border border-amber-400/70 pointer-events-none"
                      style={{ left: loop.start * PIXELS_PER_BEAT, width: (loop.end - loop.start) * PIXELS_PER_BEAT }}
                    />
                  )}
                  {ruler.map((bar, index) => (
                    <div
                      key={index}
                      className={`relative shrink-0 box-border px-1.5 flex items-center border-l ${
                        index < songBars ? 'border-slate-700' : 'border-slate-800 text-slate-600'
                      }`}
                      style={{ width: bar.beats * PIXELS_PER_BEAT }}
                    >
                      {index + 1}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {tracks.map((track, trackIndex) => {
              const color = track.color ?? trackColorAt(trackIndex);
              const current = track.id === selectedTrackId;
              return (
                <div key={track.id} className="flex border-b border-slate-800/80" style={{ height: ROW_PX }}>
                  <button
                    type="button"
                    onClick={() => selectionStore.getState().selectTrack(track.id)}
                    className={`sticky left-0 z-[5] shrink-0 flex items-center gap-2 px-2 text-left border-r border-slate-800 ${
                      current ? 'bg-slate-800' : 'bg-slate-900'
                    }`}
                    style={{ width: NAME_PX }}
                  >
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: color }} />
                    <span className={`text-[13px] font-semibold truncate ${track.muted ? 'text-slate-500 line-through' : ''}`}>
                      {track.name}
                    </span>
                  </button>
                  <div
                    className="relative shrink-0"
                    data-testid="song-row"
                    data-track={track.id}
                    onClick={e => handleRowTap(e, track.id)}
                    style={{
                      width,
                      backgroundImage: ruler
                        .map(
                          bar =>
                            `linear-gradient(to right, transparent ${bar.start * PIXELS_PER_BEAT}px, #1e293b ${bar.start * PIXELS_PER_BEAT}px, #1e293b ${bar.start * PIXELS_PER_BEAT + 1}px, transparent ${bar.start * PIXELS_PER_BEAT + 1}px)`
                        )
                        .join(','),
                    }}
                  >
                    {selectedCell?.trackId === track.id && (
                      <div
                        className="absolute top-1 bottom-1 rounded-md border-2 border-dashed border-indigo-300 pointer-events-none"
                        style={{ left: xOfBar(selectedCell.bar), width: (ruler[selectedCell.bar]?.beats ?? 4) * PIXELS_PER_BEAT }}
                      />
                    )}
                    {(drag?.kind === 'move' || drag?.kind === 'resize') && drag.trackId === track.id && (() => {
                      const span = ghostBeats(drag.startBar, drag.startBar + drag.length);
                      const refused = drag.kind === 'move' && !drag.ok;
                      return (
                        <div
                          data-testid="song-ghost"
                          className={`absolute top-0.5 bottom-0.5 z-[2] rounded-md border-2 pointer-events-none shadow-xl shadow-black/60 ${
                            refused ? 'border-rose-400 bg-rose-500/30' : 'border-white bg-white/20'
                          }`}
                          style={{ left: span.start * PIXELS_PER_BEAT, width: (span.end - span.start) * PIXELS_PER_BEAT }}
                        />
                      );
                    })()}
                    {clips
                      .filter(c => c.trackId === track.id)
                      .map(clip => {
                        const phrase = phraseById(phrases, clip.phraseId);
                        if (!phrase) return null;
                        const left = clipStartBeat(clip, project.bars, ts) * PIXELS_PER_BEAT;
                        const clipWidth = clipBeats(clip, phrases, project.bars, ts) * PIXELS_PER_BEAT;
                        const isSelected = selectedClip?.id === clip.id;
                        return (
                          <div
                            key={clip.id}
                            data-testid="song-clip"
                            data-clip={clip.id}
                            className="absolute top-1 bottom-1 rounded-md px-1.5 py-1 overflow-hidden pointer-events-none flex flex-col justify-between"
                            style={{
                              left: left + 1,
                              width: Math.max(8, clipWidth - 2),
                              background: phrase.color ?? color,
                              opacity: drag?.kind === 'move' && drag.clipId === clip.id ? 0.35 : track.muted ? 0.45 : 1,
                              boxShadow: isSelected ? '0 0 0 2px #f8fafc' : 'none',
                            }}
                          >
                            <span className="text-[12px] font-bold leading-tight text-slate-950 truncate">{phrase.name}</span>
                            {isLinked(clips, phrase.id) && (
                              <span className="text-[10px] font-semibold leading-none text-slate-900/80">linked</span>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              );
            })}

            {playheadBeat !== null && (
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-rose-500 pointer-events-none z-[6]"
                style={{ left: NAME_PX + playheadBeat * PIXELS_PER_BEAT }}
              />
            )}
          </div>
        </div>

        {selectedClip && !drag && (
          <ClipToolbar key={selectedClip.id} clipId={selectedClip.id} onEdit={onEdit} onDone={() => pick(null)} />
        )}
        {selectedCell && !drag && (
          <div className="absolute z-20 top-1 left-2 max-w-[calc(100%-1rem)] flex flex-col gap-1 items-start">
            <div role="toolbar" aria-label="Empty bar" className={barClass}>
              <span className="px-1.5 shrink-0 text-[13px] text-slate-400">Bar {selectedCell.bar + 1}</span>
              <button
                type="button"
                className={toolButton}
                disabled={freeRunAt(clips, phrases, selectedCell.trackId, selectedCell.bar) === 0}
                onClick={() => {
                  const id = newPhraseAt(selectedCell.trackId, selectedCell.bar);
                  pick(id ? { kind: 'clip', id } : null);
                }}
              >
                <Icon name="plus" size={16} />New phrase
              </button>
              <button
                type="button"
                className={toggleClass(placing)}
                aria-pressed={placing}
                disabled={phrases.length === 0}
                onClick={() => setPlacing(p => !p)}
              >
                Place…
              </button>
              <button type="button" className={toolButton} aria-label="Close" onClick={() => pick(null)}>
                <Icon name="close" size={16} />
              </button>
            </div>
            {placing && (
              <div role="group" aria-label="Phrases" className={barClass}>
                {phrases.map((phrase, index) => (
                  <button
                    key={phrase.id}
                    type="button"
                    className={toolButton}
                    onClick={() => {
                      const id = placePhraseAt(phrase.id, selectedCell.trackId, selectedCell.bar);
                      if (id) pick({ kind: 'clip', id });
                    }}
                  >
                    <span className="w-2.5 h-2.5 rounded-full" style={{ background: phrase.color ?? trackColorAt(index) }} />
                    {phrase.name}
                    <span className="text-slate-400 font-normal">{phrase.bars.length} bars</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {selectedSection && !drag && (
          <SectionToolbar
            key={selectedSection.id}
            section={selectedSection}
            ruler={songRuler}
            startRenaming={selected?.kind === 'section' && selected.rename === true}
            onDone={() => pick(null)}
          />
        )}
      </div>

      <div className="h-14 shrink-0 flex items-center gap-2 px-1">
        <button
          type="button"
          aria-pressed={project.loopEnabled ?? false}
          onClick={() => projectStore.getState().toggleLoopEnabled()}
          className={`h-11 px-3 rounded-xl text-sm font-semibold flex items-center gap-1.5 ${
            project.loopEnabled ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-200'
          }`}
        >
          <Icon name="repeat" size={18} />Repeat
        </button>
        {loop ? (
          <>
            <span className="h-11 px-3 rounded-xl bg-slate-800 flex items-center gap-2 text-sm font-semibold" data-testid="song-loop">
              {loopSpan && loopSpan.first !== loopSpan.last ? 'Bars' : 'Bar'} {barRangeLabel(project.bars, ts, loop.start, loop.end)}
              <button type="button" aria-label="Clear range" className="text-slate-400" onClick={() => setRange(null)}>
                <Icon name="close" size={16} />
              </button>
            </span>
            <button
              type="button"
              className="h-11 px-3 rounded-xl bg-slate-800 text-sm font-semibold active:bg-slate-700"
              onClick={() => {
                const id = newSectionAt(loop.start, loop.end);
                if (id) pick({ kind: 'section', id, rename: true });
              }}
            >
              Name as section
            </button>
          </>
        ) : (
          <span className="text-[13px] text-slate-400">Tap bar numbers to repeat them · hold a block to move it.</span>
        )}
      </div>
    </div>
  );
}

/** What can be done to one block: open it, play it again, move it, resize it, rename it, remove it. */
function ClipToolbar({ clipId, onEdit, onDone }: { clipId: string; onEdit: (clipId: string) => void; onDone: () => void }) {
  const project = projectStore(s => s.project);
  const [renaming, setRenaming] = useState(false);
  const clip = project?.clips.find(c => c.id === clipId);
  const phrase = project && clip ? phraseById(project.phrases, clip.phraseId) : null;
  if (!project || !clip || !phrase) return null;

  const linked = isLinked(project.clips, phrase.id);
  const length = clipEndBar(clip, project.phrases) - clip.startBar;

  return (
    <div role="toolbar" aria-label="Phrase actions" className={`absolute z-20 top-1 left-2 max-w-[calc(100%-1rem)] ${barClass}`}>
      {renaming ? (
        <NameInput
          initial={phrase.name}
          label="Phrase name"
          onCommit={name => {
            projectStore.getState().renamePhrase(phrase.id, name);
            setRenaming(false);
          }}
        />
      ) : (
        <span className="w-24 shrink-0 truncate px-1 text-center text-[13px] font-bold" title={phrase.name}>
          {phrase.name}
        </span>
      )}
      <ToolButton onClick={() => onEdit(clip.id)}>Edit</ToolButton>
      <ToolButton label="Copy after" onClick={() => repeatClip(clip.id, false)}>
        <Icon name="copy" size={16} />Copy
      </ToolButton>
      <ToolButton label="Link after" onClick={() => repeatClip(clip.id, true)}>
        <Icon name="link" size={16} />Link
      </ToolButton>
      <ToolButton label="Move left" disabled={!canNudge(project.clips, project.phrases, clip, -1)} onClick={() => nudgeClip(clip.id, -1)}>
        ◀
      </ToolButton>
      <ToolButton label="Move right" disabled={!canNudge(project.clips, project.phrases, clip, 1)} onClick={() => nudgeClip(clip.id, 1)}>
        ▶
      </ToolButton>
      <ToolButton label="Fewer bars" disabled={length <= 1} onClick={() => resizeClip(clip.id, -1)}>
        Bars −
      </ToolButton>
      <span className="px-1 text-[13px] text-slate-400 shrink-0">{length}</span>
      <ToolButton label="More bars" onClick={() => resizeClip(clip.id, 1)}>
        Bars +
      </ToolButton>
      {linked && <ToolButton onClick={() => projectStore.getState().makeClipUnique(clip.id)}>Unlink</ToolButton>}
      <ToolButton label="Rename" onClick={() => setRenaming(true)}>
        <Icon name="rename" size={16} />
      </ToolButton>
      <ToolButton
        label="Delete"
        onClick={() => {
          projectStore.getState().removeClip(clip.id);
          onDone();
        }}
      >
        <Icon name="trash" size={16} />
      </ToolButton>
      <ToolButton label="Close" onClick={onDone}>
        <Icon name="close" size={16} />
      </ToolButton>
    </div>
  );
}

/**
 * A section picked on the band: rename it, nudge either edge a bar, colour it, or take
 * it away. Its range is already the repeat.
 */
function SectionToolbar({
  section,
  ruler,
  startRenaming,
  onDone,
}: {
  section: Section;
  /** The song's bars, which the edges move along. */
  ruler: RulerBar[];
  startRenaming: boolean;
  onDone: () => void;
}) {
  const [renaming, setRenaming] = useState(startRenaming);
  const bars = sectionBars(ruler, section.startBeat, section.endBeat);
  const setBars = (first: number, end: number) => {
    const beats = barsToBeats(ruler, first, end);
    setSectionSpan(section.id, beats.start, beats.end);
  };
  return (
    <div role="toolbar" aria-label="Section actions" className={`absolute z-20 top-1 left-2 max-w-[calc(100%-1rem)] ${barClass}`}>
      {renaming ? (
        <NameInput
          initial={section.name}
          label="Section name"
          onCommit={name => {
            projectStore.getState().renameSection(section.id, name);
            setRenaming(false);
          }}
        />
      ) : (
        <span className="w-24 shrink-0 truncate px-1 text-center text-[13px] font-bold">{section.name}</span>
      )}
      <ToolButton label="Rename section" onClick={() => setRenaming(true)}>
        <Icon name="rename" size={16} />
      </ToolButton>
      <span className="px-1 text-[13px] text-slate-400 shrink-0">Start</span>
      <ToolButton label="Start earlier" disabled={bars.first <= 0} onClick={() => setBars(bars.first - 1, bars.end)}>
        ◀
      </ToolButton>
      <ToolButton label="Start later" disabled={bars.first >= bars.end - 1} onClick={() => setBars(bars.first + 1, bars.end)}>
        ▶
      </ToolButton>
      <span className="px-1 text-[13px] text-slate-400 shrink-0">End</span>
      <ToolButton label="End earlier" disabled={bars.end <= bars.first + 1} onClick={() => setBars(bars.first, bars.end - 1)}>
        ◀
      </ToolButton>
      <ToolButton label="End later" disabled={bars.end >= ruler.length} onClick={() => setBars(bars.first, bars.end + 1)}>
        ▶
      </ToolButton>
      {SECTION_COLORS.map(colour => (
        <button
          key={colour}
          type="button"
          aria-label={`Colour ${colour}`}
          aria-pressed={section.color === colour}
          onClick={() => projectStore.getState().setSectionColor(section.id, colour)}
          className={`w-7 h-7 shrink-0 mx-0.5 rounded-full ${section.color === colour ? 'ring-2 ring-white' : ''}`}
          style={{ background: colour }}
        />
      ))}
      <ToolButton
        label="Delete section"
        onClick={() => {
          projectStore.getState().removeSection(section.id);
          onDone();
        }}
      >
        <Icon name="trash" size={16} />
      </ToolButton>
      <ToolButton label="Close" onClick={onDone}>
        <Icon name="close" size={16} />
      </ToolButton>
    </div>
  );
}

function ToolButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label?: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" aria-label={label} disabled={disabled} className={toolButton} onClick={onClick}>
      {children}
    </button>
  );
}

/**
 * A name edited in place: an inline field rather than `window.prompt`, which the
 * Android WebView does not reliably show. Enter or leaving the field commits.
 */
function NameInput({ initial, label, onCommit }: { initial: string; label: string; onCommit: (name: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <input
      autoFocus
      aria-label={label}
      value={value}
      onChange={e => setValue(e.target.value)}
      onBlur={() => onCommit(value)}
      onKeyDown={e => {
        if (e.key === 'Enter') onCommit(value);
      }}
      className="w-32 h-9 shrink-0 rounded-lg bg-slate-900 border border-slate-600 px-2 text-sm"
    />
  );
}
