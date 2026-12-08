/**
 * Which shell the app is running in.
 *
 * The app ships two ways from one codebase: a browser build, whose only sound is
 * Web Audio, and a Tauri desktop build, which can additionally host native VST3
 * plugins. Everything VST3 hides behind `isTauri()` rather than behind a build
 * flag, so `npm run dev` in a browser stays a first-class way to work on the
 * parts that have nothing to do with plugins.
 *
 * The check is a property on `window` that Tauri's IPC bootstrap injects before
 * any app code runs. It is read lazily rather than captured at module load
 * because the test environment installs and removes it between cases.
 */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Whether this is an Android device, in any shell.
 *
 * The user agent rather than a Tauri plugin, because the answer is needed
 * synchronously and also in a plain mobile browser.
 */
export function isAndroid(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
}

/**
 * The Tauri desktop build — the one with a native audio engine behind it.
 *
 * `isTauri()` alone is not enough to reach for a `vst3_*` or `audio_*` command:
 * the Android build is Tauri too, but makes its sound in the webview the way
 * the browser build does, and registers none of those commands. Anything that
 * needs the engine (plugins, output device, buffer size, SFZ from a path) asks
 * this instead; plain file I/O, which both Tauri builds have, still asks
 * `isTauri()`.
 */
export function isDesktopShell(): boolean {
  return isTauri() && !isAndroid();
}

/**
 * Whether to show the touch-first mobile layout.
 *
 * Android always; elsewhere only a coarse pointer on a small screen, so a
 * touchscreen laptop keeps the desktop layout.
 */
export function isMobile(): boolean {
  if (isAndroid()) return true;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse) and (max-width: 1024px)').matches;
}
