import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MobileArrangement } from '@/components/mobile/MobileArrangement';
import { openTrackPhrase, showSong } from '@/components/mobile/mobileActions';
import { HOLD_MS } from '@/components/mobile/useLongPressDrag';
import { phraseById } from '@/engine/phrases';
import { projectStore } from '@/store/projectStore';
import { selectionStore } from '@/store/selectionStore';

// The grid's geometry, as the component lays it out. jsdom measures every element at
// 0,0, so a client position is simply these offsets added up.
const NAME_PX = 104;
const HEADER_PX = 62;
const ROW_PX = 56;
const PX_PER_BEAT = 14;

const xAtBeat = (beat: number) => NAME_PX + beat * PX_PER_BEAT;
const yAtRow = (row: number) => HEADER_PX + row * ROW_PX + ROW_PX / 2;

/**
 * A touch event with its points attached by hand: jsdom constructs no `Touch`, and a
 * plain event is all the hook reads anyway.
 */
function touch(target: Element, type: string, x: number, y: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const points = type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX: x, clientY: y, identifier: 0, target }];
  Object.defineProperty(event, 'touches', { value: points });
  Object.defineProperty(event, 'changedTouches', { value: [{ clientX: x, clientY: y, identifier: 0, target }] });
  fireEvent(target, event);
  return event;
}

const hold = () => act(() => vi.advanceTimersByTime(HOLD_MS + 50));

const clips = () => projectStore.getState().project!.clips;
const pianoId = () => projectStore.getState().project!.tracks[0].id;
const ownClip = () => clips().find(c => c.trackId === pianoId())!;
const rows = () => screen.getAllByTestId('song-row');

beforeEach(() => {
  vi.useFakeTimers();
  projectStore.getState().resetProject();
  projectStore.getState().createProject();
  selectionStore.getState().clearSelection();
  for (let i = 0; i < 8; i++) projectStore.getState().addBar();
  // A four-bar phrase on the first instrument, at bar 1.
  openTrackPhrase(pianoId());
  showSong();
  render(<MobileArrangement playheadBeat={null} onEdit={vi.fn()} />);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('holding a block', () => {
  it('carries it to the bar and row under the finger, after the hold', () => {
    let strings = '';
    act(() => {
      strings = projectStore.getState().addTrack()!;
    });
    const row = rows()[0];

    // Took hold of it in its first bar, so that bar stays under the finger.
    touch(row, 'touchstart', xAtBeat(2), yAtRow(0));
    hold();
    const move = touch(row, 'touchmove', xAtBeat(22), yAtRow(1));
    expect(move.defaultPrevented).toBe(true);
    expect(screen.getByTestId('song-ghost')).toBeInTheDocument();
    touch(row, 'touchend', xAtBeat(22), yAtRow(1));

    expect(ownClip()).toBeUndefined();
    expect(clips().find(c => c.trackId === strings)).toMatchObject({ startBar: 5 });
  });

  it('leaves a quick swipe to scroll, moving nothing', () => {
    const row = rows()[0];
    const before = projectStore.getState().project;

    touch(row, 'touchstart', xAtBeat(2), yAtRow(0));
    const swipe = touch(row, 'touchmove', xAtBeat(2) - 40, yAtRow(0));
    hold();
    const more = touch(row, 'touchmove', xAtBeat(2) - 120, yAtRow(0));
    touch(row, 'touchend', xAtBeat(2) - 120, yAtRow(0));

    expect(swipe.defaultPrevented).toBe(false);
    expect(more.defaultPrevented).toBe(false);
    expect(projectStore.getState().project).toBe(before);
  });

  it('drops nothing where another block is in the way', () => {
    act(() => {
      projectStore.getState().addPhraseClip(pianoId(), 6, 2);
    });
    const row = rows()[0];
    const before = ownClip().startBar;

    touch(row, 'touchstart', xAtBeat(2), yAtRow(0));
    hold();
    touch(row, 'touchmove', xAtBeat(22), yAtRow(0));
    touch(row, 'touchend', xAtBeat(22), yAtRow(0));

    expect(ownClip().startBar).toBe(before);
  });

  it('resizes the phrase when held by its right edge', () => {
    const row = rows()[0];

    // The block ends at beat 16; a finger a few px inside that edge grabs the edge.
    touch(row, 'touchstart', xAtBeat(16) - 5, yAtRow(0));
    hold();
    touch(row, 'touchmove', xAtBeat(24.5), yAtRow(0));
    touch(row, 'touchend', xAtBeat(24.5), yAtRow(0));

    const phrase = phraseById(projectStore.getState().project!.phrases, ownClip().phraseId)!;
    expect(phrase.bars.length).toBe(6);
    expect(ownClip().startBar).toBe(0);
  });

  it('cancels the drop\'s own click, but not a tap that follows it', () => {
    const row = rows()[0];
    touch(row, 'touchstart', xAtBeat(2), yAtRow(0));
    hold();
    touch(row, 'touchmove', xAtBeat(22), yAtRow(0));
    const release = touch(row, 'touchend', xAtBeat(22), yAtRow(0));
    expect(release.defaultPrevented).toBe(true);

    act(() => vi.advanceTimersByTime(350));
    fireEvent.click(screen.getByTestId('song-band'), { clientX: 5 });
    expect(projectStore.getState().project!.sections).toHaveLength(1);
  });

  it('treats a touch that lifts before the hold as a tap', () => {
    const row = rows()[0];
    const before = projectStore.getState().project;
    touch(row, 'touchstart', xAtBeat(2), yAtRow(0));
    touch(row, 'touchend', xAtBeat(2), yAtRow(0));
    hold();
    expect(projectStore.getState().project).toBe(before);
  });
});

describe('sections on the band', () => {
  const sections = () => projectStore.getState().project!.sections ?? [];

  it('starts a four-bar section where the empty band is tapped, with its name open', () => {
    fireEvent.click(screen.getByTestId('song-band'), { clientX: 16 * PX_PER_BEAT + 5 });
    expect(sections()).toEqual([expect.objectContaining({ startBeat: 16, endBeat: 32 })]);
    expect(screen.getByLabelText('Section name')).toBeInTheDocument();
  });

  it('stops a new section where the next one starts', () => {
    act(() => {
      projectStore.getState().addSection(8, 12, 'Chorus');
    });
    fireEvent.click(screen.getByTestId('song-band'), { clientX: 5 });
    expect(sections().find(s => s.name !== 'Chorus')).toMatchObject({ startBeat: 0, endBeat: 8 });
  });

  it('moves a held section along the band by whole bars', () => {
    act(() => {
      projectStore.getState().addSection(0, 16, 'Verse');
    });
    const section = screen.getByTestId('song-section');

    touch(section, 'touchstart', xAtBeat(4), 10);
    hold();
    touch(section, 'touchmove', xAtBeat(12), 10);
    touch(section, 'touchend', xAtBeat(12), 10);

    expect(sections()[0]).toMatchObject({ name: 'Verse', startBeat: 8, endBeat: 24 });
  });

  it('moves only the edge a section is held by', () => {
    act(() => {
      projectStore.getState().addSection(0, 16, 'Verse');
    });
    const section = screen.getByTestId('song-section');

    touch(section, 'touchstart', xAtBeat(16) - 4, 10);
    hold();
    touch(section, 'touchmove', xAtBeat(23), 10);
    touch(section, 'touchend', xAtBeat(23), 10);

    expect(sections()[0]).toMatchObject({ startBeat: 0, endBeat: 24 });
  });

  it('nudges a section\'s edges a bar at a time from its toolbar', () => {
    act(() => {
      projectStore.getState().addSection(4, 12, 'Verse');
    });
    fireEvent.click(screen.getByTestId('song-section'));
    fireEvent.click(screen.getByRole('button', { name: 'Start earlier' }));
    fireEvent.click(screen.getByRole('button', { name: 'End later' }));
    expect(sections()[0]).toMatchObject({ startBeat: 0, endBeat: 16 });
  });
});
