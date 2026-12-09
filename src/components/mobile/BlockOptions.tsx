import { useRef, useState, type ReactNode } from 'react';
import { midiToNoteLabel, segmentQuality, segmentTones, seventhColourOf, triadColourOf } from '@/engine/chords';
import { segmentVelocity } from '@/engine/chordOperations';
import { noteToStack, type PlacedSegment } from '@/engine/mobileEdit';
import { nameSegment } from '@/engine/palette';
import { segmentScale } from '@/engine/scales';
import { DEFAULT_VELOCITY } from '@/engine/voicing';
import {
  activeSpacing,
  ALTERATIONS,
  ARPEGGIO_PATTERNS,
  INVERSION_NAMES,
  SEVENTH_COLOURS,
  SPACING_PRESETS,
  spreadDenominator,
  STRUM_SPREADS,
  TRIAD_COLOURS,
} from '@/components/segmentOptions';
import type { ArpeggioPattern, Scale, SegmentBreak } from '@/types/music';
import {
  deleteNote,
  followKey,
  resetVoicing,
  resizeNote,
  setAlter,
  setBreak,
  setInversion,
  setSeventhColour,
  setSpacing,
  setTriadColour,
  setVelocity,
  shiftOctave,
  toggleDoubling,
  toggleTone,
} from './mobileActions';
import { OctaveDoublings, ToneToggles } from './ToneToggles';
import { toggleClass } from './styles';
import { Icon } from './icons';

type Panel = 'chord' | 'inversion' | 'voicing' | 'play' | 'dynamics';

const toolButton =
  'h-10 px-2.5 shrink-0 whitespace-nowrap rounded-lg text-[13px] font-semibold flex items-center gap-1.5 active:bg-slate-700 disabled:opacity-40';
const barClass =
  'h-11 max-w-full overflow-x-auto flex items-center gap-0.5 px-1 rounded-xl bg-slate-800 border border-slate-700 shadow-2xl';

interface BlockOptionsProps {
  trackId: string;
  target: PlacedSegment;
  /** The key the pads are in; a block written in another keeps its own. */
  scale: Scale;
  bpm: number;
  /** Where the next block in the same lane starts, which a longer note stops at. */
  nextStart: number | null;
  onDone: () => void;
}

/**
 * The desktop inspector for one block, folded into a phone toolbar.
 *
 * The tones sit in the bar itself, being what turns a note into a chord; everything
 * else opens a popover under it, one at a time: the chord's colour, its inversion,
 * its voicing, how it is played (block, arpeggio, strum) and how loud. Those that
 * need a chord are disabled on a single tone.
 *
 * Keyed on the block's id by the caller, so a new selection closes any popover.
 */
export function BlockOptions({ trackId, target, scale, bpm, nextStart, onDone }: BlockOptionsProps) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const segment = target.segment;
  const own = segmentScale(segment, scale);
  const stack = segment.kind === 'note' ? noteToStack(segment, own) : segment;
  const tones = stack ? segmentTones(stack, own) : [0];
  const isChord = tones.length > 1;
  const quality = stack && isChord ? segmentQuality(stack, own) : null;
  const name =
    segment.kind === 'note' ? `Note · ${midiToNoteLabel(segment.pitch ?? 60)}` : nameSegment(segment, own).chordSymbol;

  const panelButton = (id: Panel, label: string, needsChord: boolean) => (
    <button
      type="button"
      className={`${toolButton} aria-pressed:bg-slate-700`}
      aria-pressed={panel === id}
      aria-haspopup="dialog"
      disabled={needsChord && !isChord}
      title={needsChord && !isChord ? 'Add a 3rd or a 5th first' : undefined}
      onClick={() => setPanel(p => (p === id ? null : id))}
    >
      {label}
      <Icon name="chevron" size={14} className="text-slate-400" />
    </button>
  );

  return (
    <>
      <div role="toolbar" aria-label="Block actions" className={`absolute top-1 left-2 max-w-[calc(100%-1rem)] ${barClass}`}>
        {/* A fixed slot, so a name that grows or shrinks as tones are toggled never
            moves the buttons beside it out from under the finger. */}
        <span title={name} aria-label={name} className="w-28 shrink-0 truncate px-1 text-center text-[13px] font-bold">
          {name}
        </span>
        <ToneToggles tones={tones} enabled={stack !== null} onToggle={tone => toggleTone(trackId, target, tone, scale)} />
        {panelButton('chord', 'Chord', true)}
        {panelButton('inversion', 'Inversion', true)}
        {panelButton('voicing', 'Voicing', true)}
        {panelButton('play', 'Play', true)}
        {panelButton('dynamics', 'Dynamics', false)}
        <button type="button" className={toolButton} onClick={() => resizeNote(trackId, target, 0.5, nextStart)}>
          Shorter
        </button>
        <button type="button" className={toolButton} onClick={() => resizeNote(trackId, target, 2, nextStart)}>
          Longer
        </button>
        <button type="button" className={toolButton} aria-label="Octave down" onClick={() => shiftOctave(trackId, target, -1)}>
          Oct −
        </button>
        <button type="button" className={toolButton} aria-label="Octave up" onClick={() => shiftOctave(trackId, target, 1)}>
          Oct +
        </button>
        <button
          type="button"
          className={`${toolButton} text-rose-300`}
          onClick={() => {
            deleteNote(target);
            onDone();
          }}
        >
          <Icon name="trash" size={16} />
          Delete
        </button>
        <button type="button" className={`${toolButton} w-10 justify-center px-0`} aria-label="Done" onClick={onDone}>
          <Icon name="check" size={16} />
        </button>
      </div>

      {panel && (
        <div className="absolute top-[3.25rem] right-2 z-10 max-w-[calc(100%-1rem)] flex flex-col items-end gap-1">
          {panel === 'chord' && quality && (
            <>
              <Row label="Triad">
                {TRIAD_COLOURS.map(colour => (
                  <Pill
                    key={colour.value}
                    on={triadColourOf(quality) === colour.value}
                    onClick={() => setTriadColour(trackId, target, colour.value, scale)}
                  >
                    {colour.label}
                  </Pill>
                ))}
                {segment.qualityPinned && <Pill onClick={() => followKey(trackId, target, scale)}>Follow key</Pill>}
              </Row>
              {tones.includes(3) && (
                <Row label="7th">
                  {SEVENTH_COLOURS.map(colour => (
                    <Pill
                      key={colour.label}
                      on={seventhColourOf(quality) === colour.value}
                      onClick={() => setSeventhColour(trackId, target, colour.value, scale)}
                    >
                      {colour.label}
                    </Pill>
                  ))}
                </Row>
              )}
            </>
          )}

          {panel === 'inversion' && (
            <Row label="Inversion">
              {INVERSION_NAMES.slice(0, tones.length).map((label, index) => (
                <Pill key={label} on={(segment.inversion ?? 0) === index} onClick={() => setInversion(trackId, target, index, scale)}>
                  {label}
                </Pill>
              ))}
            </Row>
          )}

          {panel === 'voicing' && stack && (
            <>
              <Row label="Spacing">
                {SPACING_PRESETS.map(preset => (
                  <Pill
                    key={preset.value}
                    on={activeSpacing(stack) === preset.value}
                    disabled={preset.value !== 'close' && tones.length < 3}
                    onClick={() => setSpacing(trackId, target, preset.value, scale)}
                  >
                    {preset.label}
                  </Pill>
                ))}
                <Pill onClick={() => resetVoicing(trackId, target, scale)}>Reset</Pill>
              </Row>
              <OctaveDoublings
                tones={tones}
                doublings={stack.voicing?.doublings ?? []}
                onToggle={(tone, octaves) => toggleDoubling(trackId, target, tone, octaves, scale)}
                onClose={() => setPanel(null)}
              />
            </>
          )}

          {panel === 'play' && (
            <PlayRows
              spec={segment.voicing?.break ?? null}
              bpm={bpm}
              onChange={spec => setBreak(trackId, target, spec, scale)}
            />
          )}

          {panel === 'dynamics' && (
            <Row label="Velocity">
              <VelocitySlider value={segmentVelocity(segment)} onChange={(v, live) => setVelocity(trackId, target, v, live)} />
              {ALTERATIONS.map(({ value, label, name: title }) => (
                <Pill
                  key={value}
                  on={(segment.alter ?? 0) === value}
                  label={title}
                  onClick={() => setAlter(trackId, target, value, scale)}
                >
                  {label}
                </Pill>
              ))}
            </Row>
          )}
        </div>
      )}
    </>
  );
}

/** One popover row: a label, then its choices, sideways-scrolling when narrow. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className={barClass}>
      <span className="px-1.5 shrink-0 text-[13px] text-slate-400">{label}</span>
      {children}
    </div>
  );
}

function Pill({
  on = false,
  disabled,
  label,
  onClick,
  children,
}: {
  on?: boolean;
  disabled?: boolean;
  label?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" aria-pressed={on} aria-label={label} disabled={disabled} onClick={onClick} className={toggleClass(on)}>
      {children}
    </button>
  );
}

/** Block, arpeggio or strum, and the arpeggio's order or the strum's spread and direction. */
function PlayRows({ spec, bpm, onChange }: { spec: SegmentBreak | null; bpm: number; onChange: (spec: SegmentBreak | null) => void }) {
  const mode = spec?.mode ?? 'block';
  const pattern: ArpeggioPattern = spec?.mode === 'arpeggio' ? spec.pattern : 'up';
  const spread = spec?.mode === 'strum' ? spec.spreadBeats : STRUM_SPREADS[1];
  const direction = spec?.mode === 'strum' ? spec.direction : 'up';

  return (
    <>
      <Row label="Play">
        <Pill on={mode === 'block'} onClick={() => onChange(null)}>
          Block
        </Pill>
        <Pill on={mode === 'arpeggio'} onClick={() => onChange({ mode: 'arpeggio', pattern })}>
          Arpeggio
        </Pill>
        <Pill on={mode === 'strum'} onClick={() => onChange({ mode: 'strum', spreadBeats: spread, direction })}>
          Strum
        </Pill>
      </Row>
      {spec?.mode === 'arpeggio' && (
        <Row label="Order">
          {ARPEGGIO_PATTERNS.map(p => (
            <Pill key={p.value} on={pattern === p.value} onClick={() => onChange({ ...spec, pattern: p.value })}>
              {p.label}
            </Pill>
          ))}
        </Row>
      )}
      {spec?.mode === 'strum' && (
        <Row label="Strum">
          {STRUM_SPREADS.map(s => (
            <Pill
              key={s}
              on={spread === s}
              label={`Spread 1/${spreadDenominator(s)} beat, ${Math.round((s * 60000) / bpm)}ms`}
              onClick={() => onChange({ ...spec, spreadBeats: s })}
            >
              1/{spreadDenominator(s)}
            </Pill>
          ))}
          <Pill on={direction === 'up'} label="Strum up, lowest first" onClick={() => onChange({ ...spec, direction: 'up' })}>
            ↑
          </Pill>
          <Pill on={direction === 'down'} label="Strum down, highest first" onClick={() => onChange({ ...spec, direction: 'down' })}>
            ↓
          </Pill>
        </Row>
      )}
    </>
  );
}

/**
 * A velocity slider whose drag is one undo step: moves while held are written live,
 * and letting go commits — the desktop inspector's arrangement.
 */
function VelocitySlider({ value, onChange }: { value: number | undefined; onChange: (velocity: number, live: boolean) => void }) {
  const dragging = useRef(false);
  const commit = (v: number) => {
    dragging.current = false;
    onChange(v, false);
  };
  return (
    <div className="flex items-center gap-2 px-1 shrink-0">
      <input
        type="range"
        min={1}
        max={127}
        value={value ?? DEFAULT_VELOCITY}
        aria-label="Velocity"
        className="w-36 h-10 accent-indigo-500"
        onPointerDown={() => {
          dragging.current = true;
        }}
        onChange={e => onChange(Number(e.target.value), dragging.current)}
        onPointerUp={e => commit(Number(e.currentTarget.value))}
        onLostPointerCapture={e => {
          if (dragging.current) commit(Number(e.currentTarget.value));
        }}
      />
      <span className="w-7 text-right text-[13px] tabular-nums text-slate-300">{value ?? DEFAULT_VELOCITY}</span>
    </div>
  );
}
