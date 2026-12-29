import { useEffect, useRef } from 'react';

const FOCUSABLE =
  'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * Keeps keyboard focus inside an open dialog and gives it back to what opened it.
 * Attach the returned ref to the dialog element; give that element tabIndex={-1}
 * so it can take focus when it has nothing focusable inside.
 */
export function useDialogFocus<T extends HTMLElement = HTMLElement>(open: boolean) {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const box = ref.current;
    const focusables = () =>
      [...(box?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
    const raf = requestAnimationFrame(() => {
      // a child marked autoFocus has already taken focus: keep it
      if (box && !box.contains(document.activeElement)) (focusables()[0] ?? box).focus({ preventScroll: true });
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !box) return;
      const els = focusables();
      if (!els.length) return;
      const first = els[0];
      const last = els[els.length - 1];
      const inside = box.contains(document.activeElement);
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, [open]);
  return ref;
}
