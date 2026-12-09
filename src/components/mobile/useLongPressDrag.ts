import { useEffect, useRef, type RefObject } from 'react';

/** A drag in progress: told where the finger is, then how it ended. */
export interface DragSession {
  move: (clientX: number, clientY: number) => void;
  /** The finger lifted: commit. */
  end: () => void;
  /** The system took the touch away: put everything back. */
  cancel: () => void;
}

export interface LongPressDragOptions {
  /**
   * What a hold at this point would pick up, decided as the finger lands: a function
   * that begins the drag once the hold completes, or null when nothing here drags.
   */
  pickUp: (clientX: number, clientY: number, target: Element) => (() => DragSession) | null;
  /** How long the finger must rest before the drag begins. */
  holdMs?: number;
  /** How far the finger may wander during the hold before it counts as a scroll. */
  slopPx?: number;
  /** Room at the scroller's edges, in px, where a drag pages the view along. */
  edgePx?: number;
  /** Space at the scroller's left and top that is pinned over it, e.g. a name column. */
  insetLeft?: number;
  insetTop?: number;
}

export const HOLD_MS = 350;
const SLOP_PX = 8;
const EDGE_PX = 40;
const SCROLL_STEP_PX = 8;
/**
 * A click this soon after a drag is the drag's own release, not a tap. Only a fallback:
 * the release's click is normally cancelled at its source, on `touchend`, and the
 * window swallows one click at most, so a real tap that follows quickly still lands.
 */
const CLICK_SUPPRESS_MS = 300;

/**
 * Press and hold to pick something up; a quick swipe scrolls as it always did.
 *
 * Touch events rather than pointer events, on purpose: once the browser starts a pan
 * it cancels the pointer stream for good, but a touch stream is still ours to claim.
 * A finger that rests through the hold has not moved yet, so the browser has not
 * begun panning; the non-passive `touchmove` listener then cancels each move while
 * the drag lasts, and only then — any other swipe scrolls natively.
 *
 * Near the scroller's edges the view pages along under the finger, so a block can be
 * carried further than one screen.
 */
export function useLongPressDrag(scrollerRef: RefObject<HTMLElement | null>, options: LongPressDragOptions): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    let pending: { begin: () => DragSession; x: number; y: number; timer: number } | null = null;
    let session: DragSession | null = null;
    let last = { x: 0, y: 0 };
    let frame = 0;
    let suppressClickUntil = 0;

    const clearPending = () => {
      if (pending) window.clearTimeout(pending.timer);
      pending = null;
    };

    const stopScrolling = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };

    // Page the view while the finger sits near an edge, re-aiming the drag each step
    // since the music under the finger has moved.
    const autoScroll = () => {
      frame = 0;
      if (!session) return;
      const { edgePx = EDGE_PX, insetLeft = 0, insetTop = 0 } = optionsRef.current;
      const rect = scroller.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      let dx = 0;
      let dy = 0;
      if (last.x < rect.left + insetLeft + edgePx) dx = -SCROLL_STEP_PX;
      else if (last.x > rect.right - edgePx) dx = SCROLL_STEP_PX;
      if (last.y < rect.top + insetTop + edgePx) dy = -SCROLL_STEP_PX;
      else if (last.y > rect.bottom - edgePx) dy = SCROLL_STEP_PX;
      if (dx !== 0 || dy !== 0) {
        const before = { left: scroller.scrollLeft, top: scroller.scrollTop };
        scroller.scrollLeft += dx;
        scroller.scrollTop += dy;
        if (scroller.scrollLeft !== before.left || scroller.scrollTop !== before.top) session.move(last.x, last.y);
      }
      frame = requestAnimationFrame(autoScroll);
    };

    const onTouchStart = (e: TouchEvent) => {
      clearPending();
      if (session || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const begin = optionsRef.current.pickUp(touch.clientX, touch.clientY, e.target as Element);
      if (!begin) return;
      const timer = window.setTimeout(() => {
        if (!pending) return;
        const started = pending;
        pending = null;
        session = started.begin();
        last = { x: started.x, y: started.y };
        navigator.vibrate?.(15);
        session.move(started.x, started.y);
        frame = requestAnimationFrame(autoScroll);
      }, optionsRef.current.holdMs ?? HOLD_MS);
      pending = { begin, x: touch.clientX, y: touch.clientY, timer };
    };

    const onTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!touch) return;
      if (session) {
        if (e.cancelable) e.preventDefault();
        last = { x: touch.clientX, y: touch.clientY };
        session.move(touch.clientX, touch.clientY);
        return;
      }
      if (pending) {
        const slop = optionsRef.current.slopPx ?? SLOP_PX;
        if (Math.hypot(touch.clientX - pending.x, touch.clientY - pending.y) > slop) clearPending();
      }
    };

    const finish = (commit: boolean, e?: TouchEvent) => {
      clearPending();
      stopScrolling();
      if (!session) return;
      // No click for the release: the finger let go of a drag, it did not tap.
      if (e?.cancelable) e.preventDefault();
      const ended = session;
      session = null;
      suppressClickUntil = Date.now() + CLICK_SUPPRESS_MS;
      if (commit) ended.end();
      else ended.cancel();
    };
    const onTouchEnd = (e: TouchEvent) => finish(true, e);
    const onTouchCancel = () => finish(false);

    // A held finger is also Android's request for a context menu, and the release of a
    // drag can still arrive as a click on whatever ended up under it.
    const onContextMenu = (e: Event) => e.preventDefault();
    const onClick = (e: Event) => {
      if (Date.now() < suppressClickUntil) {
        suppressClickUntil = 0;
        e.stopPropagation();
        e.preventDefault();
      }
    };

    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: false });
    scroller.addEventListener('touchend', onTouchEnd, { passive: false });
    scroller.addEventListener('touchcancel', onTouchCancel);
    scroller.addEventListener('contextmenu', onContextMenu);
    scroller.addEventListener('click', onClick, true);
    return () => {
      clearPending();
      stopScrolling();
      session?.cancel();
      session = null;
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchCancel);
      scroller.removeEventListener('contextmenu', onContextMenu);
      scroller.removeEventListener('click', onClick, true);
    };
  }, [scrollerRef]);
}
