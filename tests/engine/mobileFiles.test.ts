import { describe, it, expect, beforeEach, vi } from 'vitest';

const save = vi.hoisted(() => vi.fn());
const open = vi.hoisted(() => vi.fn());
const writeFile = vi.hoisted(() => vi.fn());
const readFile = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/plugin-dialog', () => ({ save, open }));
vi.mock('@tauri-apps/plugin-fs', () => ({ writeFile, readFile }));

import { exportFile, fileNameFor, pickFileBytes, projectFromImport, sniffImport } from '@/engine/mobileFiles';
import { serializeProject } from '@/engine/fileIO';
import { projectToMidi } from '@/engine/midiExporter';
import { projectStore } from '@/store/projectStore';

function project(name: string) {
  projectStore.getState().createProject();
  projectStore.getState().renameProject(name);
  return projectStore.getState().project!;
}

beforeEach(() => {
  [save, open, writeFile, readFile].forEach(fn => fn.mockReset());
});

describe('importing', () => {
  it('tells a MIDI file from a project by its first bytes', () => {
    expect(sniffImport(projectToMidi(project('A')))).toBe('midi');
    expect(sniffImport(new TextEncoder().encode('{"name":"A"}'))).toBe('project');
  });

  it('reads a project file back', () => {
    const bytes = new TextEncoder().encode(serializeProject(project('Rain')));
    expect(projectFromImport(bytes).name).toBe('Rain');
  });

  it('reads a MIDI file as a project', () => {
    expect(projectFromImport(projectToMidi(project('Rain'))).tracks.length).toBeGreaterThan(0);
  });

  it('says plainly when a file is neither', () => {
    expect(() => projectFromImport(new TextEncoder().encode('hello'))).toThrow(/neither/);
    expect(() => projectFromImport(new Uint8Array([0xff, 0xfe, 0x00]))).toThrow(/neither/);
  });
});

describe('the system picker', () => {
  it('writes an export to the place the user chose', async () => {
    save.mockResolvedValue('content://docs/1');
    expect(await exportFile('Rain.json', 'text')).toBe(true);
    expect(save).toHaveBeenCalledWith({ defaultPath: 'Rain.json' });
    expect(writeFile).toHaveBeenCalledWith('content://docs/1', new TextEncoder().encode('text'));
  });

  it('treats backing out as a cancel, not an error', async () => {
    // Android rejects rather than answering null.
    save.mockRejectedValue('File picker cancelled');
    expect(await exportFile('Rain.json', 'text')).toBe(false);
    open.mockRejectedValue(new Error('File picker cancelled'));
    expect(await pickFileBytes()).toBeNull();
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('still reports a real failure', async () => {
    save.mockRejectedValue(new Error('No activity found'));
    await expect(exportFile('Rain.json', 'text')).rejects.toThrow('No activity found');
  });

  it('reads the picked file whole', async () => {
    open.mockResolvedValue('content://docs/2');
    readFile.mockResolvedValue(new Uint8Array([1, 2, 3]));
    expect(await pickFileBytes()).toEqual(new Uint8Array([1, 2, 3]));
  });
});

describe('file names', () => {
  it('keeps letters, digits and dashes', () => {
    expect(fileNameFor('My Song: take 2!', 'mid')).toBe('My-Song-take-2.mid');
    expect(fileNameFor('???', 'json')).toBe('project.json');
  });
});
