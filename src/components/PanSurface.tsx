import React, { useEffect, useRef } from 'react';
import { editorStore } from '@/store/editorStore';

/**
 * Wraps the editing surfaces so that dragging with the middle mouse button moves them.
 *
 * One wrapper rather than a gesture per view: sideways is the offset they all share,
 * and up and down is whichever pane under the pointer scrolls that way.
 *
 * The listeners are native and in the capture phase so a middle press is taken before
 * the blocks, rulers and canvas underneath see it. Several of those start a gesture of
 * their own on any button.
 */

const MIDDLE_BUTTON = 1;
/** The middle button's bit in `buttons`. */
const MIDDLE_HELD = 4;

/** The nearest pane around an element, within the surface, that scrolls vertically. */
function verticalScroller(from: EventTarget | null, surface: HTMLElement): HTMLElement | null {
  let element = from instanceof Element ? from : null;
  while (element && surface.contains(element)) {
    if (
      element instanceof HTMLElement &&
      element.scrollHeight > element.clientHeight &&
      /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)
    ) {
      return element;
    }
    element = element.parentElement;
  }
  return null;
}

export interface PanSurfaceProps {
  className?: string;
  children: React.ReactNode;
}

export const PanSurface: React.FC<PanSurfaceProps> = ({ className, children }) => {
  const isPanning = editorStore(s => s.isPanning);
  const surfaceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;

    let pan: {
      x: number;
      y: number;
      scrollX: number;
      scroller: HTMLElement | null;
      scrollTop: number;
    } | null = null;

    const end = () => {
      if (!pan) return;
      pan = null;
      editorStore.getState().setPanning(false);
    };

    const handleDown = (e: PointerEvent) => {
      if (e.button !== MIDDLE_BUTTON) return;
      // Not `preventDefault`: that would suppress the `mousedown` handled below, which
      // is the event that starts the browser's own autoscroll.
      e.stopPropagation();

      const scroller = verticalScroller(e.target, surface);
      pan = {
        x: e.clientX,
        y: e.clientY,
        scrollX: editorStore.getState().scrollX,
        scroller,
        scrollTop: scroller?.scrollTop ?? 0,
      };
      editorStore.getState().setPanning(true);
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button !== MIDDLE_BUTTON && !pan) return;
      e.preventDefault();
      e.stopPropagation();
    };

    const handleMove = (e: PointerEvent) => {
      if (!pan) return;
      // Released where no event reached us, or while another button was still down.
      if ((e.buttons & MIDDLE_HELD) === 0) {
        end();
        return;
      }
      editorStore.getState().setScrollX(pan.scrollX - (e.clientX - pan.x));
      if (pan.scroller) pan.scroller.scrollTop = pan.scrollTop - (e.clientY - pan.y);
    };

    surface.addEventListener('pointerdown', handleDown, true);
    surface.addEventListener('mousedown', handleMouseDown, true);
    // On the window, so a pan survives the pointer leaving the surface.
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', end);
    return () => {
      end();
      surface.removeEventListener('pointerdown', handleDown, true);
      surface.removeEventListener('mousedown', handleMouseDown, true);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', end);
    };
  }, []);

  return (
    <div
      ref={surfaceRef}
      data-testid="pan-surface"
      className={`${className ?? ''} ${isPanning ? 'panning' : ''}`}
    >
      {children}
    </div>
  );
};
