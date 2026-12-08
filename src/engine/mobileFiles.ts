/**
 * Moving files in and out of the phone app, through the system file picker.
 *
 * On Android the picker answers with a `content://` address rather than a path, and
 * the address often carries no file name or extension at all. So what is written is
 * whatever the caller hands over, and what is read is identified by its contents: a
 * MIDI file starts with `MThd`, and anything else is tried as a project file.
 *
 * Only the Tauri shell on a phone uses this; the browser and desktop builds keep their
 * own download and dialog paths in `useFileIO`.
 */
import type { Project } from '@/types/music';
import { deserializeProject } from '@/engine/fileIO';
import { midiToProject } from '@/engine/midiExporter';

/** A safe file name for a project: "My Song" becomes "My-Song.json". */
export function fileNameFor(name: string, extension: string): string {
  const base = name.trim().replace(/[^a-z0-9-_ ]/gi, '').replace(/\s+/g, '-') || 'project';
  return `${base}.${extension}`;
}

/** A picker the user backed out of rejects on Android rather than answering null. */
function isCancel(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /cancel/i.test(message);
}

/**
 * Ask where to put a file, and write it there. False when the user cancelled.
 *
 * No type filter is passed: Android's "create document" screen narrows the folders it
 * offers by type, and a type it does not know for `.json` would hide them all.
 */
export async function exportFile(suggestedName: string, data: Uint8Array | string): Promise<boolean> {
  const { save } = await import('@tauri-apps/plugin-dialog');
  let target: string | null;
  try {
    target = await save({ defaultPath: suggestedName });
  } catch (err) {
    if (isCancel(err)) return false;
    throw err;
  }
  if (!target) return false;
  const { writeFile } = await import('@tauri-apps/plugin-fs');
  await writeFile(target, typeof data === 'string' ? new TextEncoder().encode(data) : data);
  return true;
}

/** Let the user pick a file and read it whole. Null when they cancelled. */
export async function pickFileBytes(): Promise<Uint8Array | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  let picked: string | null;
  try {
    picked = await open({ multiple: false, directory: false });
  } catch (err) {
    if (isCancel(err)) return null;
    throw err;
  }
  if (!picked) return null;
  const { readFile } = await import('@tauri-apps/plugin-fs');
  return readFile(picked);
}

/** What kind of file some bytes are, judged by their contents. */
export function sniffImport(bytes: Uint8Array): 'midi' | 'project' {
  const header = String.fromCharCode(...bytes.subarray(0, 4));
  return header === 'MThd' ? 'midi' : 'project';
}

/** Turn an imported file into a project, or throw a message fit for the user. */
export function projectFromImport(bytes: Uint8Array): Project {
  if (sniffImport(bytes) === 'midi') return midiToProject(bytes);
  const neither = 'That file is neither a Chord Composer project nor a MIDI file.';
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(neither);
  }
  try {
    return deserializeProject(text);
  } catch (err) {
    // A file that is not JSON at all was never a project; one that is JSON but fails
    // validation probably was, and its own message says what is wrong with it.
    if (err instanceof Error && err.message.startsWith('Invalid JSON')) throw new Error(neither);
    throw err;
  }
}
