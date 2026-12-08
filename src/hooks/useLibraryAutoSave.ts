import { useCallback, useEffect, useRef } from 'react';
import type { Project } from '@/types/music';
import type { ProjectFileRef } from '@/engine/projectFile';
import { newLibraryRef } from '@/engine/projectLibrary';
import { projectStore } from '@/store/projectStore';
import { projectFileStore } from '@/store/projectFileStore';

/**
 * How long after the last edit the phone writes the project. Shorter than the
 * desktop's sidecar auto-save on purpose: the save lands first, the project is then
 * clean, and the sidecar timer stands down without ever writing.
 */
export const LIBRARY_SAVE_DELAY_MS = 1000;

interface LibrarySaving {
  ready: boolean;
  saveToRef: (ref: ProjectFileRef) => Promise<boolean>;
}

/**
 * Save the phone's project into its library file as the user works.
 *
 * A phone app has no Save button people expect to press, and Android closes apps in
 * the background without asking — so every edit is written to the project's own file
 * shortly after it is made, and at once when the app goes out of sight.
 *
 * A project with no file yet gets a new one in the library on its first edit. The
 * empty piece the app starts with is not saved until then, or every launch would
 * leave another blank project behind.
 */
export function useLibraryAutoSave(
  { ready, saveToRef }: LibrarySaving,
  enabled: boolean
): { flush: () => Promise<void> } {
  const project = projectStore(state => state.project);
  const savedSnapshot = projectFileStore(state => state.savedSnapshot);
  // The project as start-up left it: unedited, so nothing to save. `undefined` until
  // start-up has finished, which is also when saving may begin.
  const baseline = useRef<Project | null | undefined>(undefined);
  // The save being written, if any. Switching projects must wait for it: a save that
  // finished afterwards would mark its file current again, over the one just opened.
  const inFlight = useRef<Promise<void> | null>(null);
  const saveRef = useRef(saveToRef);

  useEffect(() => {
    saveRef.current = saveToRef;
  }, [saveToRef]);

  useEffect(() => {
    if (enabled && ready && baseline.current === undefined) {
      baseline.current = projectStore.getState().project;
    }
  }, [enabled, ready]);

  const flush = useCallback(async () => {
    while (inFlight.current) await inFlight.current;
    if (baseline.current === undefined) return;
    const current = projectStore.getState().project;
    const file = projectFileStore.getState();
    if (!current || current === baseline.current || current === file.savedSnapshot) return;
    const run = (async () => {
      try {
        await saveRef.current(file.ref ?? (await newLibraryRef()));
      } finally {
        inFlight.current = null;
      }
    })();
    inFlight.current = run;
    await run;
  }, []);

  // Debounced: every edit restarts the wait. Re-runs when a save lands, so edits made
  // while it was being written are picked up by the next one.
  useEffect(() => {
    if (!enabled || !ready || !project || project === savedSnapshot) return;
    const timer = setTimeout(() => void flush(), LIBRARY_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [enabled, ready, project, savedSnapshot, flush]);

  useEffect(() => {
    if (!enabled) return;
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [enabled, flush]);

  return { flush };
}
