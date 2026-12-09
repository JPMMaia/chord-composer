import { TONE_NAMES, TONE_ORDER } from '@/components/segmentOptions';
import type { ToneDoubling } from '@/types/music';
import { toggleClass } from './styles';

/** The switches in pitch order, without the root: every stack sounds its root. */
const TOGGLE_ORDER = TONE_ORDER.filter(tone => tone !== 0);

interface ToneTogglesProps {
  /** The tones the block sounds now, as indices: `[0]` for a single note. */
  tones: number[];
  /** False for a note outside the scale, which has no degree to stack thirds on. */
  enabled: boolean;
  onToggle: (tone: number) => void;
}

/**
 * The 3rd, 4th, 5th, 7th and 9th switches of the desktop inspector, sized for a finger.
 *
 * No root switch: every stack sounds its root, because a register, an inversion and a
 * captured formula are all counted from it.
 */
export function ToneToggles({ tones, enabled, onToggle }: ToneTogglesProps) {
  return (
    <div role="group" aria-label="Chord tones" className="flex shrink-0 items-center gap-0.5">
      {TOGGLE_ORDER.map(tone => {
        const name = TONE_NAMES[tone];
        const on = tones.includes(tone);
        return (
          <button
            key={tone}
            type="button"
            aria-pressed={on}
            aria-label={`${on ? 'Remove' : 'Add'} the ${name}`}
            title={enabled ? undefined : 'Only a note in the key can have tones stacked on it'}
            disabled={!enabled}
            onClick={() => onToggle(tone)}
            className={toggleClass(on)}
          >
            {name}
          </button>
        );
      })}
    </div>
  );
}

interface OctaveDoublingsProps {
  tones: number[];
  doublings: ToneDoubling[];
  onToggle: (tone: number, octaves: 1 | -1) => void;
  onClose: () => void;
}

/**
 * Each sounding tone with a copy an octave down and an octave up — the desktop
 * inspector's Doubling section, laid out as a second toolbar row so it fits a
 * phone held sideways, where there is no height to spare.
 */
export function OctaveDoublings({ tones, doublings, onToggle, onClose }: OctaveDoublingsProps) {
  return (
    <div
      role="dialog"
      aria-label="Octave doublings"
      className="h-11 max-w-full overflow-x-auto flex items-center gap-0.5 px-1 rounded-xl bg-slate-800 border border-slate-700 shadow-2xl"
    >
      {[0, ...TOGGLE_ORDER].filter(tone => tones.includes(tone)).map(tone => (
        <div key={tone} className="flex shrink-0 items-center gap-0.5 pr-1.5 mr-0.5 border-r border-slate-700">
          <span className="px-1 text-[13px] text-slate-400">{TONE_NAMES[tone]}</span>
          {([-1, 1] as const).map(octaves => {
            const on = doublings.some(d => d.tone === tone && d.octaves === octaves);
            return (
              <button
                key={octaves}
                type="button"
                aria-pressed={on}
                aria-label={`${TONE_NAMES[tone]} ${octaves > 0 ? 'an octave up' : 'an octave down'}`}
                onClick={() => onToggle(tone, octaves)}
                className={toggleClass(on)}
              >
                {octaves > 0 ? '+8ve' : '−8ve'}
              </button>
            );
          })}
        </div>
      ))}
      <button
        type="button"
        aria-label="Close octave doublings"
        onClick={onClose}
        className="h-10 px-2.5 shrink-0 rounded-lg text-[13px] font-semibold text-slate-300 active:bg-slate-700"
      >
        Close
      </button>
    </div>
  );
}
