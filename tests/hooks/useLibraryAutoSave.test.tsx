import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const newLibraryRef = vi.hoisted(() => vi.fn());
vi.mock('@/engine/projectLibrary', () => ({ newLibraryRef }));

import { useLibraryAutoSave, LIBRARY_SAVE_DELAY_MS } from '@/hooks/useLibraryAutoSave';
import { projectStore } from '@/store/projectStore';
import { projectFileStore } from '@/store/projectFileStore';
import type { ProjectFileRef } from '@/engine/projectFile';

/** A stand-in for `useFileIO`'s save: records where it wrote and marks the project saved. */
function fakeSave() {
  const calls: string[] = [];
  const saveToRef = vi.fn(async (ref: ProjectFileRef) => {
    const project = projectStore.getState().project!;
    calls.push(ref.kind === 'path' ? ref.path : ref.kind);
    projectFileStore.getState().markSaved(project, ref);
    return true;
  });
  return { calls, saveToRef };
}

beforeEach(() => {
  vi.useFakeTimers();
  projectFileStore.getState().clear();
  projectStore.getState().createProject();
  let n = 0;
  newLibraryRef.mockReset();
  newLibraryRef.mockImplementation(async () => ({ kind: 'path', path: `/lib/${++n}.json` }));
});

afterEach(() => {
  vi.useRealTimers();
});

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('saving the phone project as it changes', () => {
  it('leaves the untouched start-up project alone, and files the first edit', async () => {
    const { calls, saveToRef } = fakeSave();
    renderHook(() => useLibraryAutoSave({ ready: true, saveToRef }, true));

    await advance(LIBRARY_SAVE_DELAY_MS * 3);
    expect(calls).toEqual([]);

    act(() => projectStore.getState().renameProject('Rain'));
    await advance(LIBRARY_SAVE_DELAY_MS);
    expect(calls).toEqual(['/lib/1.json']);

    // The next edit goes to the same file.
    act(() => projectStore.getState().setBpm(90));
    await advance(LIBRARY_SAVE_DELAY_MS);
    expect(calls).toEqual(['/lib/1.json', '/lib/1.json']);
  });

  it('waits for start-up before saving anything', async () => {
    const { calls, saveToRef } = fakeSave();
    const { rerender } = renderHook(({ ready }) => useLibraryAutoSave({ ready, saveToRef }, true), {
      initialProps: { ready: false },
    });

    act(() => projectStore.getState().renameProject('Opened file'));
    await advance(LIBRARY_SAVE_DELAY_MS * 3);
    expect(calls).toEqual([]);

    // What start-up settled on is the baseline, not an edit.
    rerender({ ready: true });
    await advance(LIBRARY_SAVE_DELAY_MS * 3);
    expect(calls).toEqual([]);
  });

  it('saves at once when the app goes out of sight', async () => {
    const { calls, saveToRef } = fakeSave();
    renderHook(() => useLibraryAutoSave({ ready: true, saveToRef }, true));

    act(() => projectStore.getState().renameProject('Rain'));
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    hidden.mockRestore();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls).toEqual(['/lib/1.json']);
  });

  it('lets a flush finish the save already being written before it returns', async () => {
    let release!: () => void;
    const saveToRef = vi.fn(
      (ref: ProjectFileRef) =>
        new Promise<boolean>(resolve => {
          release = () => {
            projectFileStore.getState().markSaved(projectStore.getState().project!, ref);
            resolve(true);
          };
        })
    );
    const { result } = renderHook(() => useLibraryAutoSave({ ready: true, saveToRef }, true));

    act(() => projectStore.getState().renameProject('Rain'));
    await advance(LIBRARY_SAVE_DELAY_MS);
    expect(saveToRef).toHaveBeenCalledTimes(1);

    let flushed = false;
    void result.current.flush().then(() => (flushed = true));
    await advance(0);
    expect(flushed).toBe(false);

    await act(async () => {
      release();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(flushed).toBe(true);
    // Nothing changed since, so the flush itself wrote nothing more.
    expect(saveToRef).toHaveBeenCalledTimes(1);
  });

  it('does nothing outside the phone app', async () => {
    const { calls, saveToRef } = fakeSave();
    renderHook(() => useLibraryAutoSave({ ready: true, saveToRef }, false));
    act(() => projectStore.getState().renameProject('Rain'));
    await advance(LIBRARY_SAVE_DELAY_MS * 3);
    expect(calls).toEqual([]);
  });
});
