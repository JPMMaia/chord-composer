# Chord Composer

Write music one chord at a time. Pick a key, drag chords from the scale onto the
timeline, shape their voicings, and build a song out of reusable phrases. It plays
through the built-in General MIDI sounds, SFZ instruments, or your own VST3 plugins.

![The chord editor: a C major palette above a phrase of I–vi–IV–V blocks, with the piano roll below](docs/images/editor.png)

Chord Composer runs in the browser and as a desktop app for Windows (built with Tauri).
The desktop build adds VST3 hosting, a native low-latency audio engine, and direct
file access.

## Features

**Composing with chords**
- Choose a root and a scale (major, minor, the modes and more). The palette offers that
  scale's chords as Roman numerals (I, ii, iii, IV…), so you only see chords that fit.
- Drag chords and single notes onto the timeline. Blocks can sit anywhere, cross bar
  lines, and stack in parallel lanes.
- Voice each chord: octave, inversion, spacing, doubled or offset tones, triads up to
  ninths, strums with custom lengths, and per-block velocity.
- Save chord progressions as **formulas** and reuse them in any key. Formula libraries
  can be saved and shared (`.ccformulas`).
- Mix scales freely. Each block remembers the key it was written in.

**Arranging**
- Instruments live on separate tracks with volume, mute, solo, visibility, groups and
  timing nudge.
- Music is written in **phrases** that you place, duplicate or link in an arrangement
  view, under named song sections.
- A piano roll shows the open phrase in context with the other instruments.
- Volume and MIDI CC automation lanes, with smooth or stepped curves.
- Insert or remove bars, and give any bar its own time signature.
- Full undo/redo history.

**Playing and recording**
- Play, loop a range, use the metronome, follow the playhead, and track elapsed time.
- Record from a MIDI keyboard, with velocity, sustain pedal and quantise. The computer
  keyboard's number keys play the scale's degrees, so you can record without one.
- Use the laptop touchpad as an expression controller mapped to any CC.

**Sound**
- 128 General MIDI instruments via [smplr](https://github.com/danigb/smplr), with no
  setup needed.
- Load your own `.sfz` instruments.
- *Desktop:* host VST3 instruments, open their editors, automate their parameters, learn
  CCs, and choose the output device and buffer size.

**Files**
- Projects save as JSON, with autosave and crash recovery.
- Export to MIDI and MusicXML, and import MIDI.
- Save instrument setups as templates (`.cctemplate`).

## Getting started

You need [Node.js](https://nodejs.org/) 20.19 or newer (Vite 8 requires it).

```sh
npm install
npm run dev        # opens the web app at http://localhost:5173
```

### Desktop app

The desktop build also needs [Rust](https://www.rust-lang.org/tools/install) and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/). On Windows, that means
the MSVC build tools and WebView2.

```sh
npm run desktop          # run with hot reload
npm run desktop:build    # produce an installer under src-tauri/target/release/bundle
```

> On Windows, run Cargo and Tauri commands from PowerShell or a Developer prompt, not
> Git Bash. Git Bash's `/usr/bin/link` shadows the MSVC linker.

### Android app (work in progress)

The Android build is for sketching melodies and chord progressions. It plays through
the built-in General MIDI sounds; VST3 hosting and the native audio engine are
desktop-only.

You need [Android Studio](https://developer.android.com/studio) with the SDK, the NDK
and the command-line tools, plus `JAVA_HOME` (Android Studio's bundled JBR),
`ANDROID_HOME` and `NDK_HOME` set. See Tauri's
[Android prerequisites](https://tauri.app/start/prerequisites/#android). Then:

```sh
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android i686-linux-android
npx tauri android init   # once: generates src-tauri/gen/android
npm run android          # run on an emulator or a connected device
npm run android:build    # produce an APK
```

## Development

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server for the web app |
| `npm run build` | Type-check (`tsc -b`) and build for production |
| `npm test` | Vitest in watch mode (`npm run test:run` for a single run) |
| `npm run lint` | Oxlint |
| `cargo test` (in `src-tauri/`) | Rust tests for the audio engine and VST3 host |

### Project layout

```
src/
  components/   React UI (timeline, piano roll, arrangement, inspectors, dialogs)
  engine/       Music logic: scales, chords, voicing, scheduling, file I/O, MIDI
  hooks/        Playback, recording, shortcuts, input devices
  store/        Zustand stores (project, selection, playback, editor)
src-tauri/
  src/          Desktop shell: audio output, project files
  src/vst3/     VST3 hosting: scanning, loading, editors, render thread
tests/          Vitest suites mirroring src/
plans/          Design notes for features in progress
```

Built with React 19, TypeScript, Vite, Tailwind, Zustand and Tauri 2.

## License

[MIT](LICENSE) © João Maia
