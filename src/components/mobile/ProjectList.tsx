import { useCallback, useEffect, useState } from 'react';
import { useFileIOState } from '@/context/fileIOContext';
import { projectStore } from '@/store/projectStore';
import { projectFileStore } from '@/store/projectFileStore';
import { readRef } from '@/engine/projectFile';
import {
  addToLibrary,
  copyName,
  duplicateInLibrary,
  listLibrary,
  removeFromLibrary,
  renameInLibrary,
  uniqueName,
  untitledName,
  type LibraryEntry,
} from '@/engine/projectLibrary';
import { exportFile, fileNameFor, pickFileBytes, projectFromImport } from '@/engine/mobileFiles';
import { Icon, type IconName } from './icons';

interface ProjectListProps {
  onClose: () => void;
  /** Write the open project if it has unsaved edits; resolves once it is on disk. */
  flush: () => Promise<void>;
}

type CardMode = { id: string; kind: 'actions' | 'rename' | 'delete' } | null;

const primary = 'h-11 px-4 rounded-xl bg-indigo-500 active:bg-indigo-600 font-semibold flex items-center gap-2';
const secondary = 'h-11 px-4 rounded-xl bg-slate-800 active:bg-slate-700 font-semibold flex items-center gap-2';

function editedLabel(date: Date | null): string {
  if (!date) return '';
  return `Edited ${date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
}

/**
 * "My projects": every song on the phone, newest first.
 *
 * Opening, creating and importing all write the open project out first, so leaving
 * it here never loses an edit made in the last second. Import copies the file into
 * the library; the original stays wherever it came from.
 */
export function ProjectList({ onClose, flush }: ProjectListProps) {
  const fileIO = useFileIOState();
  const currentPath = projectFileStore(s => (s.ref?.kind === 'path' ? s.ref.path : null));
  const [entries, setEntries] = useState<LibraryEntry[] | null>(null);
  const [mode, setMode] = useState<CardMode>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setEntries(await listLibrary());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not list your projects.');
      setEntries([]);
    }
  }, []);

  useEffect(() => {
    // Write the open project first, so its card shows what is on screen right now.
    void flush().then(refresh);
  }, [flush, refresh]);

  /** Run one action with the screen locked and errors shown, then re-list. */
  const act = (fn: () => Promise<unknown>, after: 'refresh' | 'close' = 'refresh') => async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMode(null);
    try {
      await fn();
      if (after === 'close') onClose();
      else await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const names = (entries ?? []).map(e => e.name);

  /** Start an empty project with a name of its own; it is saved on its first edit. */
  const startNew = (name: string) => {
    fileIO.handleNew();
    const store = projectStore.getState();
    store.createProject();
    // The same four empty bars the app starts with.
    for (let i = 0; i < 4; i++) store.addBar();
    store.renameProject(name);
  };

  const handleNew = act(async () => {
    await flush();
    startNew(untitledName(names));
  }, 'close');

  const handleImport = act(async () => {
    const bytes = await pickFileBytes();
    if (!bytes) return;
    const project = projectFromImport(bytes);
    await flush();
    // A file exported from here and brought back would otherwise sit beside its
    // original under the very same name.
    const ref = await addToLibrary({ ...project, name: uniqueName(project.name, names) });
    if (await fileIO.openRef(ref)) onClose();
  });

  const handleOpen = (entry: LibraryEntry) =>
    act(async () => {
      if (entry.ref.path === currentPath) return;
      await flush();
      if (!(await fileIO.openRef(entry.ref))) throw new Error(`Could not open “${entry.name}”.`);
    }, 'close');

  const handleDuplicate = (entry: LibraryEntry) =>
    act(async () => {
      await flush();
      await duplicateInLibrary(entry.ref, copyName(entry.name, names));
    });

  const handleExport = (entry: LibraryEntry) =>
    act(async () => {
      await flush();
      await exportFile(fileNameFor(entry.name, 'json'), await readRef(entry.ref));
    });

  const handleRename = (entry: LibraryEntry) =>
    act(async () => {
      const name = draft.trim();
      if (!name || name === entry.name) return;
      if (entry.ref.path === currentPath) {
        // The open project is renamed in the store, and saved from there like any edit.
        projectStore.getState().renameProject(name);
        await flush();
      } else {
        await renameInLibrary(entry.ref, name);
      }
    });

  const handleDelete = (entry: LibraryEntry) =>
    act(async () => {
      const wasOpen = entry.ref.path === currentPath;
      if (wasOpen) await flush();
      await removeFromLibrary(entry.ref);
      if (!wasOpen) return;
      // The open project is gone: carry on in the newest one left, or a fresh one.
      const next = (entries ?? []).find(e => e.ref.path !== entry.ref.path && !e.unreadable);
      if (next) await fileIO.openRef(next.ref);
      else startNew(untitledName([]));
    });

  return (
    <div className="absolute inset-0 z-30 bg-slate-900 flex flex-col" role="dialog" aria-label="My projects">
      <header className="h-16 shrink-0 px-3 flex items-center gap-2 border-b border-slate-800">
        <button type="button" className="w-11 h-11 rounded-xl bg-slate-800 flex items-center justify-center" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
        <h1 className="flex-1 text-[18px] font-bold px-1">My projects</h1>
        <button type="button" className={secondary} disabled={busy} onClick={handleImport}>
          <Icon name="import" size={18} />
          Import
        </button>
        <button type="button" className={primary} disabled={busy} onClick={handleNew}>
          <Icon name="plus" size={18} />
          New project
        </button>
      </header>

      {error && (
        <div role="alert" className="mx-3 mt-3 px-3 py-2 rounded-xl bg-rose-950 border border-rose-800 text-[14px] flex items-center gap-2">
          <span className="flex-1">{error}</span>
          <button type="button" className="h-9 px-3 rounded-lg bg-slate-800 font-semibold" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3">
        {entries === null ? (
          <p className="text-slate-400 p-4">Loading…</p>
        ) : entries.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-400">
            <p className="text-[16px] font-semibold text-slate-200">No projects yet</p>
            <p className="text-[14px]">Your songs are saved here as you work. Start one, or import a file from your desktop.</p>
          </div>
        ) : (
          <ul className="grid grid-cols-3 xl:grid-cols-4 gap-3 items-start">
            {entries.map(entry => {
              const id = entry.ref.path;
              const isOpen = id === currentPath;
              const cardMode = mode?.id === id ? mode.kind : null;
              return (
                <li
                  key={id}
                  className={`relative rounded-2xl bg-slate-800 border min-h-28 flex flex-col ${
                    isOpen ? 'border-indigo-400' : 'border-slate-700'
                  }`}
                >
                  {cardMode === 'rename' ? (
                    <form
                      className="p-3 flex flex-col gap-2"
                      onSubmit={e => {
                        e.preventDefault();
                        void handleRename(entry)();
                      }}
                    >
                      <input
                        aria-label="Project name"
                        autoFocus
                        className="h-11 px-3 rounded-lg bg-slate-900 border border-slate-600 text-[15px]"
                        value={draft}
                        onChange={e => setDraft(e.target.value)}
                      />
                      <div className="flex gap-2">
                        <button type="submit" className={primary}>Rename</button>
                        <button type="button" className={secondary} onClick={() => setMode(null)}>Cancel</button>
                      </div>
                    </form>
                  ) : cardMode === 'delete' ? (
                    <div className="p-3 flex flex-col gap-2">
                      <p className="text-[14px]">Delete “{entry.name}”? This cannot be undone.</p>
                      <div className="flex gap-2">
                        <button type="button" className="h-11 px-4 rounded-xl bg-rose-600 active:bg-rose-700 font-semibold" onClick={handleDelete(entry)}>
                          Delete
                        </button>
                        <button type="button" className={secondary} onClick={() => setMode(null)}>Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="flex-1 text-left p-3 pr-14 rounded-2xl active:bg-slate-700 disabled:opacity-60"
                        disabled={busy || entry.unreadable}
                        onClick={handleOpen(entry)}
                      >
                        <div className="text-[16px] font-bold truncate">{entry.name}</div>
                        <div className="text-[13px] text-slate-400 truncate">{entry.summary}</div>
                        <div className="text-[12px] text-slate-500 mt-1 truncate">{editedLabel(entry.modifiedAt)}</div>
                        {isOpen && <div className="text-[12px] font-semibold text-indigo-300 mt-1">Open now</div>}
                      </button>
                      <button
                        type="button"
                        aria-label={`Actions for ${entry.name}`}
                        aria-expanded={cardMode === 'actions'}
                        className="absolute top-2 right-2 w-11 h-11 rounded-xl flex items-center justify-center active:bg-slate-700"
                        onClick={() => setMode(cardMode === 'actions' ? null : { id, kind: 'actions' })}
                      >
                        <Icon name="more" />
                      </button>
                      {cardMode === 'actions' && (
                        <div role="menu" className="grid grid-cols-4 gap-1 p-1.5 border-t border-slate-700">
                          {(
                            [
                              ['rename', 'Rename', () => { setDraft(entry.name); setMode({ id, kind: 'rename' }); }],
                              ['copy', 'Duplicate', handleDuplicate(entry)],
                              ['export', 'Export', handleExport(entry)],
                              ['trash', 'Delete', () => setMode({ id, kind: 'delete' })],
                            ] as [IconName, string, () => void][]
                          ).map(([icon, label, onClick]) => (
                            <button
                              key={label}
                              type="button"
                              role="menuitem"
                              disabled={busy || (entry.unreadable && icon !== 'trash')}
                              className={`h-14 rounded-lg flex flex-col items-center justify-center gap-0.5 text-[12px] font-semibold active:bg-slate-700 disabled:opacity-40 ${
                                icon === 'trash' ? 'text-rose-300' : ''
                              }`}
                              onClick={onClick}
                            >
                              <Icon name={icon} size={18} />
                              {label}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
