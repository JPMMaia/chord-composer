import { describe, it, expect, afterEach, vi } from 'vitest';
import { isAndroid, isDesktopShell, isMobile, isTauri } from '@/engine/platform';

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

function asAndroid(): void {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ANDROID_UA);
}

/** Tauri injects this on `window` before any app code runs. */
const MARKER = '__TAURI_INTERNALS__';

function withMarker(): void {
  (window as unknown as Record<string, unknown>)[MARKER] = {};
}

afterEach(() => {
  delete (window as unknown as Record<string, unknown>)[MARKER];
  vi.restoreAllMocks();
});

describe('isDesktopShell', () => {
  it('is false in a plain browser', () => {
    expect(isDesktopShell()).toBe(false);
  });

  it('is true in Tauri on a desktop', () => {
    withMarker();
    expect(isDesktopShell()).toBe(true);
  });

  // The Android build is Tauri but registers no engine commands: asking it to
  // scan for plugins would reject, not return an empty list.
  it('is false in Tauri on Android', () => {
    withMarker();
    asAndroid();
    expect(isTauri()).toBe(true);
    expect(isAndroid()).toBe(true);
    expect(isDesktopShell()).toBe(false);
  });
});

describe('isMobile', () => {
  it('is false on a desktop browser', () => {
    expect(isMobile()).toBe(false);
  });

  it('is true on Android', () => {
    asAndroid();
    expect(isMobile()).toBe(true);
  });

  it('is true for a coarse pointer on a small screen', () => {
    const matchMedia = vi.fn((query: string) => ({ matches: query.includes('coarse') }) as MediaQueryList);
    vi.stubGlobal('matchMedia', matchMedia);
    try {
      expect(isMobile()).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('isTauri', () => {
  it('is false in a plain browser', () => {
    expect(isTauri()).toBe(false);
  });

  it('is true once the Tauri IPC bootstrap is present', () => {
    withMarker();
    expect(isTauri()).toBe(true);
  });

  // Read lazily rather than captured at import time, or the first test file to
  // import the module would freeze the answer for every later one.
  it('re-reads the marker on every call', () => {
    expect(isTauri()).toBe(false);
    withMarker();
    expect(isTauri()).toBe(true);
    delete (window as unknown as Record<string, unknown>)[MARKER];
    expect(isTauri()).toBe(false);
  });
});
