import { useEffect, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { noteAtTap, type PlacedSegment } from '@/engine/mobileEdit';

/** One bar of the ruler: where it starts and how long it is, in beats. */
export interface RulerBar {
  start: number;
  beats: number;
}

/** How a chord block reads, worked out by the shell from the block and its key. */
export interface ChordFace {
  numeral: string;
  symbol: string;
  badge: string;
  fill: string;
}

interface MobileTimelineProps {
  bars: RulerBar[];
  chords: PlacedSegment[];
  notes: PlacedSegment[];
  /** The melody row's pitches, highest first — one row each. */
  rowPitches: number[];
  faceOf: (chord: PlacedSegment) => ChordFace;
  noteColor: string;
  selectedId: string | null;
  /** Where the next melody note goes, or null to hide the cursor. */
  cursorBeat: number | null;
  /** The playhead in phrase beats, or null when nothing is playing. */
  playheadBeat: number | null;
  pixelsPerBeat: number;
  onPickChord: (chord: PlacedSegment | null) => void;
  /** A tap on the melody row: the note it picked, or null and the beat it landed on. */
  onTapMelody: (note: PlacedSegment | null, beat: number) => void;
}

/** The chord row's height, in px; the melody row takes the rest. */
const CHORD_ROW_PX = 56;
const RULER_PX = 24;
/** Width of the row labels on the left. */
const LABEL_PX = 64;
/** Room past the last bar, so the cursor at the end is not against the edge. */
const TAIL_PX = 96;
/** How far, in rows, a tap may be from a note and still pick it: a fingertip. */
const REACH_PX = 22;

/**
 * The open phrase as two rows: chords over melody, under a bar ruler.
 *
 * Scrolls sideways with the finger, the native way; nothing here captures the
 * pointer, so a swipe is a scroll and a tap is a tap.
 */
export function MobileTimeline({
  bars,
  chords,
  notes,
  rowPitches,
  faceOf,
  noteColor,
  selectedId,
  cursorBeat,
  playheadBeat,
  pixelsPerBeat,
  onPickChord,
  onTapMelody,
}: MobileTimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const totalBeats = bars.reduce((sum, bar) => sum + bar.beats, 0);
  const width = totalBeats * pixelsPerBeat + TAIL_PX;
  const rowOf = (pitch: number) => {
    const index = rowPitches.indexOf(pitch);
    return index < 0 ? 0 : index;
  };

  // Keep what is being worked on in view: the playhead while playing, else the
  // cursor as notes are written past the right edge.
  const focusBeat = playheadBeat ?? cursorBeat;
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || focusBeat === null) return;
    const x = focusBeat * pixelsPerBeat;
    const margin = 48;
    if (x < scroller.scrollLeft + margin || x > scroller.scrollLeft + scroller.clientWidth - margin) {
      scroller.scrollLeft = Math.max(0, x - scroller.clientWidth / 3);
    }
  }, [focusBeat, pixelsPerBeat]);

  // A click rather than a pointer-down: the browser sends no click for a touch that
  // turned into a scroll, so swiping the row along never moves the cursor.
  const handleMelodyTap = (e: ReactMouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const beat = (e.clientX - rect.left) / pixelsPerBeat;
    const rowHeight = rect.height / Math.max(1, rowPitches.length);
    const row = (e.clientY - rect.top) / rowHeight;
    const reach = REACH_PX / rowHeight;
    onTapMelody(noteAtTap(notes, rowOf, beat, row, reach), beat);
  };

  return (
    <div className="flex flex-1 min-h-0 bg-slate-950 rounded-2xl overflow-hidden">
      <div
        className="shrink-0 flex flex-col border-r border-slate-800 text-xs font-semibold text-slate-400"
        style={{ width: LABEL_PX }}
      >
        <div style={{ height: RULER_PX }} />
        <div className="flex items-center pl-3 border-t border-slate-800" style={{ height: CHORD_ROW_PX }}>
          Chords
        </div>
        <div className="flex-1 flex items-center pl-3 border-t border-slate-800">Melody</div>
      </div>

      <div ref={scrollRef} className="flex-1 min-w-0 overflow-x-auto overflow-y-hidden">
        <div className="relative h-full flex flex-col" style={{ width }}>
          <div className="flex font-mono text-[11px] text-slate-400" style={{ height: RULER_PX }}>
            {bars.map((bar, index) => (
              <div
                key={index}
                className="shrink-0 box-border px-2 pt-1 border-l border-slate-700"
                style={{ width: bar.beats * pixelsPerBeat }}
              >
                {index + 1}
              </div>
            ))}
          </div>

          <div
            className="relative border-t border-slate-800"
            style={{ height: CHORD_ROW_PX }}
            onClick={e => {
              if (e.target === e.currentTarget) onPickChord(null);
            }}
          >
            {chords.map(chord => {
              const face = faceOf(chord);
              const selected = chord.segment.id === selectedId;
              return (
                <button
                  key={chord.segment.id}
                  type="button"
                  aria-label={`Chord ${face.numeral}, ${face.symbol}`}
                  aria-pressed={selected}
                  onClick={() => onPickChord(selected ? null : chord)}
                  className="absolute top-1.5 flex items-center gap-2 px-2.5 rounded-xl text-white text-left overflow-hidden"
                  style={{
                    left: chord.start * pixelsPerBeat + 2,
                    width: Math.max(28, chord.segment.duration * pixelsPerBeat - 4),
                    height: CHORD_ROW_PX - 12,
                    background: face.fill,
                    boxShadow: selected ? '0 0 0 2px #f8fafc' : 'none',
                  }}
                >
                  <span className="text-[17px] font-bold">{face.numeral}</span>
                  <span className="text-xs opacity-85 truncate">{face.symbol}</span>
                  {face.badge && <span className="ml-auto text-[10px] opacity-85 shrink-0">{face.badge}</span>}
                </button>
              );
            })}
          </div>

          <div
            className="relative flex-1 border-t border-slate-800"
            onClick={handleMelodyTap}
            data-testid="melody-row"
            style={{
              backgroundImage: [
                ...bars.map(
                  bar =>
                    `linear-gradient(to right, transparent ${bar.start * pixelsPerBeat}px, #334155 ${bar.start * pixelsPerBeat}px, #334155 ${bar.start * pixelsPerBeat + 1}px, transparent ${bar.start * pixelsPerBeat + 1}px)`
                ),
                `repeating-linear-gradient(to right, #1e293b 0 1px, transparent 1px ${pixelsPerBeat}px)`,
              ].join(','),
            }}
          >
            {rowPitches.map((_, index) =>
              index % 2 === 1 ? (
                <div
                  key={index}
                  className="absolute left-0 right-0 bg-slate-900/60 pointer-events-none"
                  style={{ top: `${(index / rowPitches.length) * 100}%`, height: `${100 / rowPitches.length}%` }}
                />
              ) : null
            )}
            {notes.map(note => {
              const selected = note.segment.id === selectedId;
              const row = rowOf(note.segment.pitch ?? 60);
              return (
                <div
                  key={note.segment.id}
                  className="absolute rounded pointer-events-none"
                  style={{
                    left: note.start * pixelsPerBeat + 1,
                    width: Math.max(6, note.segment.duration * pixelsPerBeat - 3),
                    top: `calc(${(row / rowPitches.length) * 100}% + 1px)`,
                    height: `calc(${100 / rowPitches.length}% - 2px)`,
                    background: noteColor,
                    boxShadow: selected ? '0 0 0 2px #f8fafc' : 'none',
                  }}
                />
              );
            })}
            {cursorBeat !== null && (
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-indigo-300 pointer-events-none"
                style={{ left: cursorBeat * pixelsPerBeat }}
              >
                <div className="absolute top-0 -left-1 w-2.5 h-1.5 rounded-b bg-indigo-300" />
              </div>
            )}
          </div>

          {playheadBeat !== null && (
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-rose-500 pointer-events-none"
              style={{ left: playheadBeat * pixelsPerBeat }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
