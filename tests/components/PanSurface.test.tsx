import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PanSurface } from '@/components/PanSurface';
import { editorStore } from '@/store/editorStore';

const MIDDLE = { button: 1, buttons: 4 };

const onPointerDown = vi.fn();
const onMouseDown = vi.fn();

/** A surface holding one pane that scrolls vertically, which jsdom has to be told. */
function renderSurface() {
  render(
    <PanSurface>
      <div data-testid="pane" style={{ overflowY: 'auto' }}>
        <div data-testid="block" onPointerDown={onPointerDown} onMouseDown={onMouseDown} />
      </div>
    </PanSurface>
  );
  const pane = screen.getByTestId('pane');
  Object.defineProperty(pane, 'scrollHeight', { value: 1000 });
  Object.defineProperty(pane, 'clientHeight', { value: 200 });
  pane.scrollTop = 300;
  return { pane, block: screen.getByTestId('block') };
}

describe('PanSurface', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    editorStore.setState({ scrollX: 500, maxScrollX: 2000, isPanning: false });
  });

  afterEach(cleanup);

  it('moves the view with a middle-drag, both ways', () => {
    const { pane, block } = renderSurface();

    fireEvent.pointerDown(block, { ...MIDDLE, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { buttons: 4, clientX: 60, clientY: 130 });

    expect(editorStore.getState().scrollX).toBe(540);
    expect(pane.scrollTop).toBe(270);
  });

  it('keeps a middle press from the blocks underneath, and from autoscroll', () => {
    const { block } = renderSurface();

    fireEvent.pointerDown(block, MIDDLE);
    // `fireEvent` returns false when the event was default-prevented.
    expect(fireEvent.mouseDown(block, MIDDLE)).toBe(false);

    expect(onPointerDown).not.toHaveBeenCalled();
    expect(onMouseDown).not.toHaveBeenCalled();
  });

  it('leaves a left-drag to the blocks underneath', () => {
    const { block } = renderSurface();

    fireEvent.pointerDown(block, { button: 0, buttons: 1, clientX: 100 });
    fireEvent.mouseDown(block, { button: 0, buttons: 1 });
    fireEvent.pointerMove(window, { buttons: 1, clientX: 60 });

    expect(onPointerDown).toHaveBeenCalled();
    expect(onMouseDown).toHaveBeenCalled();
    expect(editorStore.getState().scrollX).toBe(500);
  });

  it.each([
    ['release', () => fireEvent.pointerUp(window)],
    ['the window losing focus', () => fireEvent.blur(window)],
    ['a move without the button held', () => fireEvent.pointerMove(window, { buttons: 0 })],
  ])('ends on %s', (_name, finish) => {
    const { block } = renderSurface();

    fireEvent.pointerDown(block, { ...MIDDLE, clientX: 100 });
    expect(editorStore.getState().isPanning).toBe(true);

    finish();
    expect(editorStore.getState().isPanning).toBe(false);
    fireEvent.pointerMove(window, { buttons: 4, clientX: 0 });
    expect(editorStore.getState().scrollX).toBe(500);
  });
});
