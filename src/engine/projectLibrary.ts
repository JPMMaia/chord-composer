/**
 * The phone's project library: one file per project in the app's private storage.
 *
 * A phone has no folder the user browses for their songs, and the system file picker
 * hands back addresses the app cannot write to later — so on Android the projects
 * live where the app can always reach them, and the projects screen lists that folder.
 * Moving a song to or from a desktop is an import or an export (see `mobileFiles.ts`).
 *
 * Every file here is an ordinary project file, written through the same `project_*`
 * commands as on desktop and referenced by an ordinary `path` ref. So quick-save, the
 * auto-save sidecar and recovery all work on it unchanged.
 */
import type { Project } from '@/types/music';
import { deserializeProject, serializeProject } from '@/engine/fileIO';
import { autosaveRef, readRef, removeRef, writeRef, type ProjectFileRef } from '@/engine/projectFile';
import { isDesktopShell, isTauri } from '@/engine/platform';
import { generateId } from '@/utils/id';

/** One project in the library, as the projects screen shows it. */
export interface LibraryEntry {
  ref: ProjectFileRef & { kind: 'path' };
  name: string;
  /** e.g. "C major · 120 BPM"; empty when the file could not be read. */
  summary: string;
  modifiedAt: Date | null;
  /** The file exists but is not a project this app can open. */
  unreadable: boolean;
}

/** True where projects live in the library: the Tauri shell on a phone or tablet. */
export function libraryAvailable(): boolean {
  return isTauri() && !isDesktopShell();
}

async function libraryDir(): Promise<string> {
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  return join(await appDataDir(), 'projects');
}

/** A fresh file in the library for a project that has none yet. */
export async function newLibraryRef(): Promise<ProjectFileRef & { kind: 'path' }> {
  const { join } = await import('@tauri-apps/api/path');
  return { kind: 'path', path: await join(await libraryDir(), `${generateId()}.json`) };
}

/** What a library card says about a project file's contents. */
export function summarize(text: string): Pick<LibraryEntry, 'name' | 'summary' | 'unreadable'> {
  try {
    const parsed = JSON.parse(text) as Partial<Project>;
    const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name : 'Untitled';
    const parts: string[] = [];
    if (parsed.key) parts.push(`${parsed.key} ${parsed.keyMode === 'minor' ? 'minor' : 'major'}`);
    if (typeof parsed.bpm === 'number') parts.push(`${Math.round(parsed.bpm)} BPM`);
    return { name, summary: parts.join(' · '), unreadable: false };
  } catch {
    return { name: 'Unreadable file', summary: '', unreadable: true };
  }
}

/** Most recently changed first; files with no date last. */
export function sortEntries(entries: LibraryEntry[]): LibraryEntry[] {
  return [...entries].sort((a, b) => (b.modifiedAt?.getTime() ?? 0) - (a.modifiedAt?.getTime() ?? 0));
}

/** Every project in the library, newest first. */
export async function listLibrary(): Promise<LibraryEntry[]> {
  const { invoke } = await import('@tauri-apps/api/core');
  const files = await invoke<{ path: string; modifiedMs: number | null }[]>('project_list', {
    dir: await libraryDir(),
  });
  const entries = await Promise.all(
    files.map(async (file): Promise<LibraryEntry> => {
      const ref = { kind: 'path' as const, path: file.path };
      const modifiedAt = typeof file.modifiedMs === 'number' ? new Date(file.modifiedMs) : null;
      try {
        return { ref, modifiedAt, ...summarize(await invoke<string>('project_read', { path: file.path })) };
      } catch {
        return { ref, modifiedAt, name: 'Unreadable file', summary: '', unreadable: true };
      }
    })
  );
  return sortEntries(entries);
}

/**
 * The name a copy gets: "Song copy", then "Song copy 2" and so on, skipping any the
 * library already has so two copies never look alike on the projects screen.
 */
export function copyName(name: string, taken: readonly string[]): string {
  const base = `${name.replace(/ copy( \d+)?$/, '')} copy`;
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) {
    if (!taken.includes(`${base} ${n}`)) return `${base} ${n}`;
  }
}

/** `name` itself if the library has no project by that name, else "name 2", "name 3"… */
export function uniqueName(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name;
  for (let n = 2; ; n++) {
    if (!taken.includes(`${name} ${n}`)) return `${name} ${n}`;
  }
}

/** "Song 1", "Song 2"…: the first a new project can take without a clash. */
export function untitledName(taken: readonly string[]): string {
  for (let n = 1; ; n++) {
    if (!taken.includes(`Song ${n}`)) return `Song ${n}`;
  }
}

/** Remove a project from the library, along with any auto-save beside it. */
export async function removeFromLibrary(ref: ProjectFileRef): Promise<void> {
  await removeRef(ref);
  const sidecar = autosaveRef(ref);
  if (sidecar) await removeRef(sidecar);
}

/** Write a project into the library as a new file. A new id keeps it its own project. */
export async function addToLibrary(project: Project): Promise<ProjectFileRef & { kind: 'path' }> {
  const ref = await newLibraryRef();
  await writeRef(ref, serializeProject({ ...project, id: generateId(), updatedAt: new Date() }));
  return ref;
}

/** Copy a project file under a new name. */
export async function duplicateInLibrary(ref: ProjectFileRef, name: string): Promise<void> {
  const project = deserializeProject(await readRef(ref));
  await addToLibrary({ ...project, name });
}

/** Rename a project that is not open, in its file. */
export async function renameInLibrary(ref: ProjectFileRef, name: string): Promise<void> {
  const project = deserializeProject(await readRef(ref));
  await writeRef(ref, serializeProject({ ...project, name, updatedAt: new Date() }));
}
