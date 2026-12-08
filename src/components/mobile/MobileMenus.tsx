import { projectStore } from '@/store/projectStore';
import { useFileIOState } from '@/context/fileIOContext';
import { exportFile, fileNameFor } from '@/engine/mobileFiles';
import { projectToMidi } from '@/engine/midiExporter';
import { projectToMusicXML } from '@/engine/musicxmlExporter';
import { serializeProject } from '@/engine/fileIO';

export type OpenMenu = 'projects' | 'more' | 'tracks' | null;

interface MobileMenusProps {
  open: 'projects' | 'more';
  /** The phone app: exports go through the system picker rather than a download. */
  library: boolean;
  onClose: () => void;
  /** Report a failure; the menu has closed by then, so it cannot show one itself. */
  onError: (message: string) => void;
}

const item =
  'h-11 px-3 rounded-lg text-left text-[14px] font-semibold active:bg-slate-700 disabled:text-slate-500';

/**
 * The two menus: the project (☰, top left) and everything else (⋮, top right).
 *
 * The project menu is a stand-in until the phone has its own projects list; it
 * offers the same New / Open / Save the desktop's File menu does.
 */
export function MobileMenus({ open, library, onClose, onError }: MobileMenusProps) {
  const fileIO = useFileIOState();
  const metronomeEnabled = projectStore(s => s.project?.metronomeEnabled ?? false);
  const toggleMetronome = projectStore(s => s.toggleMetronome);

  const run = (fn: () => unknown) => () => {
    onClose();
    void fn();
  };

  /** Export the open project through the system picker, in one of three forms. */
  const exportAs = (kind: 'json' | 'mid' | 'musicxml') => async () => {
    const project = projectStore.getState().project;
    if (!project) return;
    const data =
      kind === 'json' ? serializeProject(project) : kind === 'mid' ? projectToMidi(project) : projectToMusicXML(project);
    try {
      await exportFile(fileNameFor(project.name, kind), data);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  return (
    <div className="absolute inset-0 z-20">
      <button type="button" aria-label="Close menu" className="absolute inset-0" onClick={onClose} />
      <div
        role="menu"
        className={`absolute top-14 w-60 p-1.5 rounded-2xl bg-slate-800 border border-slate-700 shadow-2xl flex flex-col ${
          open === 'projects' ? 'left-2' : 'right-2'
        }`}
      >
        {open === 'projects' ? (
          <>
            <button type="button" role="menuitem" className={item} onClick={run(fileIO.handleNew)}>
              New project
            </button>
            <button type="button" role="menuitem" className={item} onClick={run(fileIO.handleOpen)}>
              Open…
            </button>
            <button type="button" role="menuitem" className={item} onClick={run(fileIO.handleSave)}>
              Save
            </button>
            <button type="button" role="menuitem" className={item} onClick={run(fileIO.handleSaveAs)}>
              Save as…
            </button>
          </>
        ) : (
          <>
            {library && (
              <button type="button" role="menuitem" className={item} onClick={run(exportAs('json'))}>
                Export project file
              </button>
            )}
            <button type="button" role="menuitem" className={item} onClick={run(library ? exportAs('mid') : fileIO.handleExportMidi)}>
              Export MIDI
            </button>
            <button type="button" role="menuitem" className={item} onClick={run(library ? exportAs('musicxml') : fileIO.handleExportMusicXML)}>
              Export MusicXML
            </button>
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={metronomeEnabled}
              className={`${item} flex items-center justify-between`}
              onClick={run(toggleMetronome)}
            >
              Metronome
              <span className={metronomeEnabled ? 'text-indigo-300' : 'text-slate-500'}>{metronomeEnabled ? 'On' : 'Off'}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
