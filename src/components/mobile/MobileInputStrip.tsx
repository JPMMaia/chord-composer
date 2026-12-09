/** One degree pad. */
export interface DegreePad {
  degree: number;
  label: string;
  /** Outlined: the selected note sits on this pad's pitch. */
  current: boolean;
}

interface MobileInputStripProps {
  /** The lane the pads write into, from 0. */
  lane: number;
  laneCount: number;
  onLane: (lane: number) => void;
  onAddLane: () => void;
  /** Remove the lane being written in; the shell asks first when it holds notes. */
  onRemoveLane: () => void;
  laneColor: string;
  pads: DegreePad[];
  onPad: (index: number) => void;
  onRest: () => void;
  onOctave: (direction: -1 | 1) => void;
  stepLabel: string;
  onCycleStep: () => void;
  listen: boolean;
  onToggleListen: () => void;
}

/**
 * What a finger writes with: the scale's degrees as pads, into one lane at a time.
 *
 * The lane switcher is what lets notes stack in time: blocks may not overlap within
 * a lane, so a second line, or a held note under a tune, goes in another lane.
 *
 * Every control here is at least 44 px in both directions.
 */
export function MobileInputStrip({
  lane,
  laneCount,
  onLane,
  onAddLane,
  onRemoveLane,
  laneColor,
  pads,
  onPad,
  onRest,
  onOctave,
  stepLabel,
  onCycleStep,
  listen,
  onToggleListen,
}: MobileInputStripProps) {
  return (
    <div className="h-24 shrink-0 flex gap-2">
      <div role="group" aria-label="Lane" className="w-[92px] shrink-0 flex flex-col gap-1 p-1 bg-slate-950 rounded-2xl">
        <button
          type="button"
          aria-label={`Lane ${lane + 1} of ${laneCount}, tap for the next`}
          onClick={() => onLane((lane + 1) % laneCount)}
          className="flex-1 rounded-xl bg-slate-800 flex items-center justify-center gap-1.5 text-[13px] font-semibold active:bg-slate-700"
        >
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: laneColor }} />
          Lane {lane + 1}
          <span className="text-[11px] font-normal text-slate-400">/{laneCount}</span>
        </button>
        <div className="flex-1 flex gap-1">
          <button
            type="button"
            aria-label={`Remove lane ${lane + 1}`}
            onClick={onRemoveLane}
            disabled={laneCount <= 1}
            className="flex-1 rounded-xl text-[15px] font-semibold text-slate-300 active:bg-slate-800 disabled:opacity-30"
          >
            −
          </button>
          <button
            type="button"
            aria-label="New lane"
            onClick={onAddLane}
            className="flex-1 rounded-xl text-[15px] font-semibold text-slate-300 active:bg-slate-800"
          >
            +
          </button>
        </div>
      </div>

      <div className="flex-1 flex gap-1.5 min-w-0">
        <button
          type="button"
          aria-label="Pads an octave down"
          onClick={() => onOctave(-1)}
          className="w-10 shrink-0 rounded-2xl bg-slate-800 text-xl font-semibold active:bg-slate-700"
        >
          −
        </button>
        <div
          className="flex-1 grid gap-1.5 min-w-0"
          style={{
            gridTemplateColumns: `repeat(${pads.length + 1}, minmax(0, 1fr))`,
          }}
        >
          {pads.map((pad, index) => (
            <button
              key={index}
              type="button"
              aria-label={`Scale degree ${pad.degree}, ${pad.label}`}
              onClick={() => onPad(index)}
              className="rounded-2xl bg-slate-800 text-slate-100 flex flex-col items-center justify-center gap-0.5 active:bg-indigo-500"
              style={{ boxShadow: pad.current ? '0 0 0 3px #f8fafc' : 'none' }}
            >
              <span className="text-[22px] font-bold leading-none">{pad.degree}</span>
              <span className="text-xs opacity-80">{pad.label}</span>
            </button>
          ))}
          <button
            type="button"
            aria-label="Rest: skip one step"
            onClick={onRest}
            disabled={listen}
            className="rounded-2xl border border-dashed border-slate-600 text-slate-300 flex flex-col items-center justify-center gap-0.5 disabled:opacity-40 active:bg-slate-800"
          >
            <span className="text-[15px] font-bold leading-none">Rest</span>
            <span className="text-xs text-slate-400">skip</span>
          </button>
        </div>
        <button
          type="button"
          aria-label="Pads an octave up"
          onClick={() => onOctave(1)}
          className="w-10 shrink-0 rounded-2xl bg-slate-800 text-xl font-semibold active:bg-slate-700"
        >
          +
        </button>
        <div className="w-[72px] shrink-0 flex flex-col gap-1.5">
          <button
            type="button"
            aria-label={`Step length ${stepLabel}, tap to change`}
            onClick={onCycleStep}
            className="flex-1 rounded-xl bg-slate-800 flex flex-col items-center justify-center leading-tight active:bg-slate-700"
          >
            <span className="text-[10px] font-semibold text-slate-400">STEP</span>
            <span className="text-base font-bold">{stepLabel}</span>
          </button>
          <button
            type="button"
            aria-pressed={listen}
            onClick={onToggleListen}
            className={`flex-1 rounded-xl text-[13px] font-semibold ${listen ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400'}`}
          >
            Listen
          </button>
        </div>
      </div>
    </div>
  );
}
