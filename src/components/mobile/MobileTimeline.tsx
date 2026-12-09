import { useEffect, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { noteAtTap, rulerBarAt, type PlacedSegment, type RulerBar } from '@/engine/mobileEdit';
import { laneOf } from '@/engine/timeline';
import type { ChordSegment } from '@/types/music';

export type { RulerBar };

interface MobileTimelineProps {
  bars: RulerBar[];
  /** Every block of the phrase, in every lane. */
  blocks: PlacedSegment[];
  /** The lane being written in: drawn solid, the others dimmed behind it. */
  activeLane: number;
  /** The roll's pitches, highest first — one row each. */
  rowPitches: number[];
  /** The pitches a block sounds, one bar each: one for a note, several for a stack. */
  pitchesOf: (segment: ChordSegment) => number[];
  noteColor: string;
  selectedId: string | null;
  /** Where the next note goes, or null to hide the cursor. */
  cursorBeat: number | null;
  /** The playhead in phrase beats, or null when nothing is playing. */
  playheadBeat: number | null;
  pixelsPerBeat: number;
  /** Room kept clear above the highest row, in px, for a toolbar drawn over the roll. */
  topInset?: number;
  /** A tap on the roll: the block it picked, or null and the beat it landed on. */
  onTap: (block: PlacedSegment | null, beat: number) => void;
  /** The stretch Play repeats, in phrase beats, or null for the whole phrase. */
  loopBeats?: { start: number; end: number } | null;
  /** A tap on a bar number, by bar index. */
  onRulerTap?: (barIndex: number) => void;
}

/** Tall enough for a fingertip: the ruler is where a repeat is set. */
const RULER_PX = 32;
/** Room past the last bar, so the cursor at the end is not against the edge. */
const TAIL_PX = 96;
/** How far, in px, a tap may be from a note and still pick it: a fingertip. */
const REACH_PX = 22;

const BREAK_BADGES: Record<string, string> = { arpeggio: 'arp', strum: 'strum' };

/**
 * The open phrase as one piano roll under a bar ruler, every lane on it.
 *
 * Scrolls sideways with the finger, the native way; nothing here captures the
 * pointer, so a swipe is a scroll and a tap is a tap.
 */
export function MobileTimeline({
  bars,
  blocks,
  activeLane,
  rowPitches,
  pitchesOf,
  noteColor,
  selectedId,
  cursorBeat,
  playheadBeat,
  pixelsPerBeat,
  topInset = 0,
  onTap,
  loopBeats = null,
  onRulerTap,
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
  // turned into a scroll, so swiping the roll along never moves the cursor.
  const handleTap = (e: ReactMouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const beat = (e.clientX - rect.left) / pixelsPerBeat;
    const rowHeight = (rect.height - topInset) / Math.max(1, rowPitches.length);
    const row = (e.clientY - rect.top - topInset) / rowHeight;
    const reach = REACH_PX / rowHeight;
    // The lane being written in wins a tap where lanes overlap; another lane's block
    // is still reachable where this one has nothing.
    const own = blocks.filter(b => laneOf(b.segment) === activeLane);
    const picked = noteAtTap(own, rowOf, beat, row, reach, pitchesOf) ?? noteAtTap(blocks, rowOf, beat, row, reach, pitchesOf);
    onTap(picked, beat);
  };

  // The active lane last, so it draws over the dimmed ones.
  const ordered = [
    ...blocks.filter(b => laneOf(b.segment) !== activeLane),
    ...blocks.filter(b => laneOf(b.segment) === activeLane),
  ];

  return (
    <div className="flex flex-1 min-h-0 bg-slate-950 rounded-2xl overflow-hidden">
      <div ref={scrollRef} className="flex-1 min-w-0 overflow-x-auto overflow-y-hidden">
        <div className="relative h-full flex flex-col" style={{ width }}>
          <div
            className="relative flex font-mono text-[12px] text-slate-400"
            style={{ height: RULER_PX }}
            data-testid="ruler"
            onClick={e => {
              const rect = e.currentTarget.getBoundingClientRect();
              const index = rulerBarAt(bars, (e.clientX - rect.left) / pixelsPerBeat);
              if (index >= 0) onRulerTap?.(index);
            }}
          >
            {loopBeats && (
              <div
                data-testid="ruler-loop"
                className="absolute top-1 bottom-1 rounded-md bg-amber-400/30 border border-amber-400/70 pointer-events-none"
                style={{ left: loopBeats.start * pixelsPerBeat, width: (loopBeats.end - loopBeats.start) * pixelsPerBeat }}
              />
            )}
            {bars.map((bar, index) => (
              <div
                key={index}
                className={`relative shrink-0 box-border px-2 flex items-center border-l border-slate-700 ${
                  loopBeats && bar.start >= loopBeats.start && bar.start < loopBeats.end ? 'text-amber-200 font-bold' : ''
                }`}
                style={{ width: bar.beats * pixelsPerBeat }}
              >
                {index + 1}
              </div>
            ))}
          </div>

          <div
            className="relative flex-1 border-t border-slate-800"
            onClick={handleTap}
            data-testid="roll"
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
            <div className="absolute left-0 right-0 bottom-0 pointer-events-none" style={{ top: topInset }}>
              {rowPitches.map((_, index) =>
                index % 2 === 1 ? (
                  <div
                    key={index}
                    className="absolute left-0 right-0 bg-slate-900/60 pointer-events-none"
                    style={{ top: `${(index / rowPitches.length) * 100}%`, height: `${100 / rowPitches.length}%` }}
                  />
                ) : null
              )}
              {ordered.flatMap(block => {
                const selected = block.segment.id === selectedId;
                const active = laneOf(block.segment) === activeLane;
                const pitches = pitchesOf(block.segment);
                const top = Math.min(...pitches.map(rowOf));
                const badge = BREAK_BADGES[block.segment.voicing?.break?.mode ?? ''];
                const left = block.start * pixelsPerBeat + 1;
                const barWidth = Math.max(6, block.segment.duration * pixelsPerBeat - 3);
                // A stack draws one bar per pitch, all of them one block.
                const drawn = pitches.map(pitch => (
                  <div
                    key={`${block.segment.id}:${pitch}`}
                    data-testid="roll-note"
                    data-lane={laneOf(block.segment)}
                    className="absolute rounded pointer-events-none"
                    style={{
                      left,
                      width: barWidth,
                      top: `calc(${(rowOf(pitch) / rowPitches.length) * 100}% + 1px)`,
                      height: `calc(${100 / rowPitches.length}% - 2px)`,
                      background: active ? noteColor : 'transparent',
                      border: active ? 'none' : `1.5px solid ${noteColor}`,
                      opacity: active ? 1 : 0.45,
                      boxShadow: selected ? '0 0 0 2px #f8fafc' : 'none',
                    }}
                  />
                ));
                if (badge && pitches.length > 0) {
                  drawn.push(
                    <span
                      key={`${block.segment.id}:badge`}
                      className="absolute text-[9px] font-semibold leading-none text-slate-200 pointer-events-none"
                      style={{ left: left + 2, top: `calc(${(top / rowPitches.length) * 100}% - 10px)` }}
                    >
                      {badge}
                    </span>
                  );
                }
                return drawn;
              })}
            </div>
            {loopBeats && (
              <div
                className="absolute top-0 bottom-0 bg-amber-400/5 border-x border-amber-400/40 pointer-events-none"
                style={{ left: loopBeats.start * pixelsPerBeat, width: (loopBeats.end - loopBeats.start) * pixelsPerBeat }}
              />
            )}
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
