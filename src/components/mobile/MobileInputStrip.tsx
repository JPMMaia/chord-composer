export type InputTab = 'chords' | 'melody';

/** One chord on the palette, as the strip shows it. */
export interface ChordKey {
  numeral: string;
  symbol: string;
  fill: string;
  /** Outlined: the selected chord is this one, so a tap here changes nothing. */
  current: boolean;
}

/** One degree pad. */
export interface DegreePad {
  degree: number;
  label: string;
  /** Outlined: the selected note sits on this pad's pitch. */
  current: boolean;
}

interface MobileInputStripProps {
  tab: InputTab;
  onTab: (tab: InputTab) => void;
  chordKeys: ChordKey[];
  /** True when a chord is selected, so a chord tap replaces it rather than adding one. */
  replacingChord: boolean;
  onChord: (index: number) => void;
  pads: DegreePad[];
  onPad: (index: number) => void;
  onRest: () => void;
  onOctave: (direction: -1 | 1) => void;
  stepLabel: string;
  onCycleStep: () => void;
  listen: boolean;
  onToggleListen: () => void;
}

const tabClass = (on: boolean) =>
  `flex-1 rounded-xl text-[13px] font-semibold ${on ? 'bg-indigo-600 text-white' : 'text-slate-400'}`;

/**
 * What a finger writes with: the scale's chords, or its degrees as pads.
 *
 * Every control here is at least 44 px in both directions.
 */
export function MobileInputStrip({
  tab,
  onTab,
  chordKeys,
  replacingChord,
  onChord,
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
      <div role="tablist" aria-label="Input" className="w-[92px] shrink-0 flex flex-col gap-1 p-1 bg-slate-950 rounded-2xl">
        <button type="button" role="tab" aria-selected={tab === 'chords'} onClick={() => onTab('chords')} className={tabClass(tab === 'chords')}>
          Chords
        </button>
        <button type="button" role="tab" aria-selected={tab === 'melody'} onClick={() => onTab('melody')} className={tabClass(tab === 'melody')}>
          Melody
        </button>
      </div>

      {tab === 'chords' ? (
        <div
          className="flex-1 grid gap-1.5"
          style={{ gridTemplateColumns: `repeat(${chordKeys.length}, minmax(0, 1fr))` }}
        >
          {chordKeys.map((key, index) => (
            <button
              key={index}
              type="button"
              aria-label={`${replacingChord ? 'Replace with' : 'Add'} ${key.numeral} chord, ${key.symbol}`}
              onClick={() => onChord(index)}
              className="rounded-2xl text-white flex flex-col items-center justify-center gap-0.5 active:brightness-125"
              style={{ background: key.fill, boxShadow: key.current ? '0 0 0 3px #f8fafc' : 'none' }}
            >
              <span className="text-[22px] font-bold leading-none">{key.numeral}</span>
              <span className="text-xs opacity-90">{key.symbol}</span>
            </button>
          ))}
        </div>
      ) : (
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
            style={{ gridTemplateColumns: `repeat(${pads.length + 1}, minmax(0, 1fr))` }}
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
      )}
    </div>
  );
}
