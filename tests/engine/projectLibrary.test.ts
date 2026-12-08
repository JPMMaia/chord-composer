import { describe, it, expect, beforeEach, vi } from 'vitest';

// A pretend app-storage folder: Tauri's IPC needs a real native host, so the
// `project_*` commands are answered from a map of path to contents instead.
const files = vi.hoisted(() => new Map<string, { text: string; modifiedMs: number }>());
const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args: Record<string, string>) => {
    switch (command) {
      case 'project_list':
        return [...files.entries()]
          .filter(([path]) => path.startsWith(`${args.dir}/`) && !path.endsWith('.autosave.json'))
          .map(([path, file]) => ({ path, modifiedMs: file.modifiedMs }));
      case 'project_read': {
        const file = files.get(args.path);
        if (!file) throw new Error(`missing ${args.path}`);
        return file.text;
      }
      case 'project_write':
        files.set(args.path, { text: args.contents, modifiedMs: Date.now() });
        return null;
      case 'project_remove':
        files.delete(args.path);
        return null;
    }
    throw new Error(`unexpected ${command}`);
  })
);
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/path', () => ({
  appDataDir: async () => '/data',
  join: async (...parts: string[]) => parts.join('/'),
}));

import {
  addToLibrary,
  copyName,
  duplicateInLibrary,
  listLibrary,
  removeFromLibrary,
  renameInLibrary,
  summarize,
  uniqueName,
  untitledName,
} from '@/engine/projectLibrary';
import { serializeProject, deserializeProject } from '@/engine/fileIO';
import { projectStore } from '@/store/projectStore';

function freshProject(name: string) {
  projectStore.getState().createProject();
  projectStore.getState().renameProject(name);
  return projectStore.getState().project!;
}

beforeEach(() => {
  files.clear();
  invoke.mockClear();
});

describe('what a card says about a file', () => {
  it('names the project and gives its key and tempo', () => {
    const text = JSON.stringify({ name: 'Rain', key: 'A', keyMode: 'minor', bpm: 92.4 });
    expect(summarize(text)).toEqual({ name: 'Rain', summary: 'A minor · 92 BPM', unreadable: false });
  });

  it('marks a file that is not JSON as unreadable rather than failing the list', () => {
    expect(summarize('not json').unreadable).toBe(true);
  });
});

describe('names', () => {
  it('numbers copies past the ones already taken', () => {
    expect(copyName('Rain', [])).toBe('Rain copy');
    expect(copyName('Rain', ['Rain copy'])).toBe('Rain copy 2');
    // A copy of a copy is another copy of the original, not "Rain copy copy".
    expect(copyName('Rain copy 2', ['Rain copy', 'Rain copy 2'])).toBe('Rain copy 3');
  });

  it('numbers an import whose name is already taken', () => {
    expect(uniqueName('Rain', ['Snow'])).toBe('Rain');
    expect(uniqueName('Rain', ['Rain', 'Rain 2'])).toBe('Rain 3');
  });

  it('gives a new project the first free "Song n"', () => {
    expect(untitledName([])).toBe('Song 1');
    expect(untitledName(['Song 1', 'Song 3'])).toBe('Song 2');
  });
});

describe('the library folder', () => {
  it('lists the projects newest first and leaves auto-saves out', async () => {
    files.set('/data/projects/a.json', { text: serializeProject(freshProject('Older')), modifiedMs: 1000 });
    files.set('/data/projects/b.json', { text: serializeProject(freshProject('Newer')), modifiedMs: 2000 });
    files.set('/data/projects/b.autosave.json', { text: '{}', modifiedMs: 3000 });

    const entries = await listLibrary();
    expect(entries.map(e => e.name)).toEqual(['Newer', 'Older']);
    expect(entries[0].ref).toEqual({ kind: 'path', path: '/data/projects/b.json' });
  });

  it('adds a project as a file of its own, under a new id', async () => {
    const project = freshProject('Imported');
    const ref = await addToLibrary(project);
    expect(ref.path).toMatch(/^\/data\/projects\/.+\.json$/);
    const written = deserializeProject(files.get(ref.path)!.text);
    expect(written.name).toBe('Imported');
    expect(written.id).not.toBe(project.id);
  });

  it('duplicates and renames in the files themselves', async () => {
    const ref = await addToLibrary(freshProject('Rain'));
    await duplicateInLibrary(ref, 'Rain copy');
    await renameInLibrary(ref, 'Storm');

    const names = (await listLibrary()).map(e => e.name).sort();
    expect(names).toEqual(['Rain copy', 'Storm']);
  });

  it('deletes a project together with its auto-save', async () => {
    const ref = await addToLibrary(freshProject('Rain'));
    const sidecar = ref.path.replace(/\.json$/, '.autosave.json');
    files.set(sidecar, { text: '{}', modifiedMs: 1 });

    await removeFromLibrary(ref);
    expect(files.has(ref.path)).toBe(false);
    expect(files.has(sidecar)).toBe(false);
  });
});
