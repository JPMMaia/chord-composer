import { projectStore } from '@/store/projectStore';
import { gmInstrumentsByFamily, gmLabel } from '@/engine/instrumentCatalog';
import { trackColorAt } from '@/utils/constants';
import { Icon } from './icons';

interface MobileTrackDrawerProps {
  currentTrackId: string;
  onPick: (trackId: string) => void;
  onClose: () => void;
}

/**
 * The instruments, as a drawer from the left: pick one to edit its phrase, change
 * what it sounds like, mute it, or add another.
 *
 * Only the General MIDI sounds are offered — the phone has no SFZ or plugin hosting —
 * but an instrument set to one on the desktop keeps it and shows its name.
 */
export function MobileTrackDrawer({ currentTrackId, onPick, onClose }: MobileTrackDrawerProps) {
  const tracks = projectStore(s => s.project?.tracks) ?? [];
  const setTrackInstrument = projectStore(s => s.setTrackInstrument);
  const toggleTrackMute = projectStore(s => s.toggleTrackMute);
  const addTrack = projectStore(s => s.addTrack);
  const families = gmInstrumentsByFamily();

  return (
    <div className="absolute inset-0 z-20 bg-slate-950/60">
      <button type="button" aria-label="Close instruments" className="absolute inset-0" onClick={onClose} />
      <div className="absolute top-0 bottom-0 left-0 w-80 p-3 bg-slate-800 shadow-2xl flex flex-col gap-2 overflow-y-auto">
        <div className="h-9 flex items-center text-base font-bold">Instruments</div>
        {tracks.map((track, index) => {
          const current = track.id === currentTrackId;
          return (
            <div key={track.id} className={`rounded-xl ${current ? 'bg-slate-700' : 'bg-slate-900'}`}>
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => onPick(track.id)}
                  aria-current={current}
                  className="flex-1 min-w-0 h-14 flex items-center gap-3 px-3 text-left"
                >
                  <span className="w-3 h-3 rounded-full shrink-0" style={{ background: track.color ?? trackColorAt(index) }} />
                  <span className="min-w-0 flex flex-col">
                    <span className="text-sm font-semibold truncate">{track.name}</span>
                    <span className="text-xs text-slate-400 truncate">{gmLabel(track.instrument)}</span>
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={track.muted}
                  aria-label={`Mute ${track.name}`}
                  onClick={() => toggleTrackMute(track.id)}
                  className={`w-11 h-11 mr-1.5 rounded-lg text-sm font-bold ${track.muted ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-400'}`}
                >
                  M
                </button>
              </div>
              {current && (
                <label className="block px-3 pb-3">
                  <span className="sr-only">Sound</span>
                  <select
                    value={track.instrument}
                    onChange={e => setTrackInstrument(track.id, e.target.value)}
                    className="w-full h-11 rounded-lg bg-slate-900 border border-slate-600 px-2 text-sm"
                  >
                    {!families.some(f => f.instruments.some(i => i.id === track.instrument)) && (
                      <option value={track.instrument}>{gmLabel(track.instrument)}</option>
                    )}
                    {families.map(family => (
                      <optgroup key={family.family} label={family.family}>
                        {family.instruments.map(instrument => (
                          <option key={instrument.id} value={instrument.id}>
                            {instrument.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
              )}
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => {
            const id = addTrack();
            if (id) onPick(id);
          }}
          className="h-12 shrink-0 rounded-xl border border-dashed border-slate-500 text-slate-300 text-sm font-semibold flex items-center justify-center gap-2"
        >
          <Icon name="plus" size={18} />Add instrument
        </button>
      </div>
    </div>
  );
}
