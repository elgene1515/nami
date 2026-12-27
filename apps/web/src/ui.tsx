// Small building blocks shared by the screens.
import { SIGN_OUT_TITLE } from '@nami/shared';
import { Component, useEffect, useId, useLayoutEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { peso } from './lib/format';
import { NO_EDGES, endScrollLeft, regionProps, sameEdges, scrollEdges, shouldPlaceAtEnd, type ScrollEdges } from './lib/scrollx';
import { backdropCloses, trapIndex } from './lib/signout';

/**
 * "Sign out of NAMI?" (2026-12-26): asked before every sign-out on the web
 * (header, menu, Settings), in NAMI's own style (the sheet's look), never the
 * browser's confirm box. Focus starts on Cancel and stays inside (Tab and
 * Shift+Tab wrap); Escape, Cancel or a whole click beside it closes it (not
 * the second click of a double click on Sign out). Above every other layer,
 * the menu drawer included (styles.css .confirm-backdrop).
 */
export function SignOutDialog({
  text,
  onConfirm,
  onCancel,
}: {
  /** The plain line under the title (shared texts: with or without the PIN). */
  text: string;
  onConfirm: () => void;
  /** How it was closed without signing out: its Cancel button, the Escape key, or a click beside it. */
  onCancel: (how: 'cancel' | 'escape' | 'outside') => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const textId = useId();
  // The newest handler, so the key listener is added once and not again on every redraw of the page.
  const cancelled = useRef(onCancel);
  cancelled.current = onCancel;
  /** When it opened, and whether the current press started on the backdrop (garp-header-signout M1). */
  const openedAt = useRef(performance.now());
  const pressedOnBackdrop = useRef(false);
  // Focus moves in once, on Cancel (the safe choice).
  useEffect(() => cancel.current?.focus(), []);
  useEffect(() => {
    // Capture phase, and Escape stops here (garp-header-signout N1): no other Escape handler on the page
    // (the menu, a form sheet behind) runs as well, whichever was added first.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        cancelled.current('escape');
        return;
      }
      if (e.key !== 'Tab' || !box.current) return;
      const controls = Array.from(box.current.querySelectorAll<HTMLElement>('button:not([disabled])'));
      const next = controls[trapIndex(controls.indexOf(document.activeElement as HTMLElement), controls.length, e.shiftKey)];
      if (next) {
        e.preventDefault();
        next.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <div
      className="backdrop confirm-backdrop"
      onMouseDown={(e) => {
        pressedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const closes = backdropCloses({
          pressedOnBackdrop: pressedOnBackdrop.current,
          releasedOnBackdrop: e.target === e.currentTarget,
          msSinceOpen: performance.now() - openedAt.current,
        });
        pressedOnBackdrop.current = false;
        if (closes) onCancel('outside');
      }}
    >
      <div ref={box} className="sheet confirm" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={textId}>
        <h2 id={titleId}>{SIGN_OUT_TITLE}</h2>
        <p id={textId} className="muted">
          {text}
        </p>
        <div className="form-buttons">
          <span className="grow" />
          <button ref={cancel} type="button" className="ghost" onClick={() => onCancel('cancel')}>
            Cancel
          </button>
          <button type="button" className="danger" onClick={onConfirm}>
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

/** An amount; null means a total too large to show exactly. */
export function Money({ minor, sign = false, className = '' }: { minor: number | null; sign?: boolean; className?: string }) {
  if (minor === null) return <span className={`money neg ${className}`.trim()}>Too large</span>;
  const tone = minor < 0 ? 'neg' : minor > 0 && sign ? 'pos' : '';
  const text = sign && minor > 0 ? `+${peso(minor)}` : peso(minor);
  return <span className={`money ${tone} ${className}`.trim()}>{text}</span>;
}

/** A form panel. While `busy` (a save is running) Escape, the backdrop and × do not close it, so the result is always seen. */
export function Sheet({ title, onClose, busy = false, children }: { title: string; onClose: () => void; busy?: boolean; children: ReactNode }) {
  const close = busy ? () => {} : onClose;
  useEffect(() => {
    if (busy) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="icon" onClick={close} disabled={busy} aria-label="Close">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={`field ${error ? 'has-error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {error ? <div className="field-error">{error}</div> : hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          type="button"
          key={o.value}
          role="radio"
          aria-checked={o.value === value}
          className={o.value === value ? 'on' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Notice({ kind, children }: { kind: 'error' | 'warn' | 'info'; children: ReactNode }) {
  return <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Bar({ value }: { value: number }) {
  return (
    <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      <div style={{ width: `${Math.round(value * 100)}%` }} />
    </div>
  );
}

export function FormButtons({
  busy,
  onCancel,
  submit = 'Save',
  children,
}: {
  busy: boolean;
  onCancel: () => void;
  submit?: string;
  children?: ReactNode;
}) {
  return (
    <div className="form-buttons">
      {children}
      <span className="grow" />
      <button type="button" className="ghost" onClick={onCancel} disabled={busy}>
        Cancel
      </button>
      <button type="submit" className="primary" disabled={busy}>
        {busy ? 'Saving…' : submit}
      </button>
    </div>
  );
}

export function Problems({ error, list }: { error: string | null; list?: string[] }) {
  if (!error && !list?.length) return null;
  return (
    <Notice kind="error">
      {error}
      {list?.length ? (
        <ul>
          {list.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : null}
    </Notice>
  );
}

/** Keeps one broken screen from blanking the whole page (garp-stage2-web N3). */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: string | null }> {
  state = { failed: null as string | null };

  static getDerivedStateFromError(e: unknown) {
    return { failed: e instanceof Error ? e.message : String(e) };
  }

  componentDidCatch(e: unknown, info: ErrorInfo) {
    console.error('[nami-web] screen failed:', e, info.componentStack);
  }

  render() {
    if (this.state.failed) {
      return (
        <Notice kind="error">
          This screen could not be shown ({this.state.failed}). Try another tab or reload the page.
        </Notice>
      );
    }
    return this.props.children;
  }
}

export function Loading({ error, loading }: { error: string | null; loading: boolean }) {
  if (error) return <Notice kind="error">{error}</Notice>;
  if (loading) return <p className="muted">Loading…</p>;
  return null;
}

/**
 * Narrow screens (2026-12-26): a box that scrolls sideways on its own when
 * what is inside is wider than the screen, so the page itself never does
 * (touch, a trackpad, Shift+wheel, and the arrow keys once it has focus). It
 * only becomes a scrolling box while its content overflows (data-scrolls):
 * a box that fits stays a plain box, so wide screens look exactly as before
 * (the rows keep their shadow) and nothing ever reaches over the content
 * around it. While it scrolls it is a keyboard stop named "<label>, scrolls
 * sideways" with the focus ring, and a soft fade shows on each side with more
 * to see (CSS ::before and ::after, which never take a click or a tap).
 * `startAtEnd` shows the far end (the newest month) the first time it
 * overflows. `room` leaves space under a scrolling list for its shadow.
 * Keep one element as its content (the sizes of a replaced one are watched
 * again too). Helpers: lib/scrollx.ts.
 */
export function ScrollX({
  label,
  startAtEnd = false,
  room = false,
  hidden,
  children,
}: {
  label: string;
  startAtEnd?: boolean;
  room?: boolean;
  hidden?: boolean;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<ScrollEdges>(NO_EDGES);
  const [focused, setFocused] = useState(false);
  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const next = scrollEdges(el.scrollLeft, el.scrollWidth, el.clientWidth);
      setEdges((now) => (sameEdges(now, next) ? now : next));
    };
    measure();
    // A turned phone, a resized window, a folded day opened, new figures: measured again.
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    const watch = () => {
      sizes?.disconnect();
      sizes?.observe(el);
      for (const child of Array.from(el.children)) sizes?.observe(child);
    };
    watch();
    // Content swapped for another element: watch the new one.
    const swaps =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            watch();
            measure();
          });
    swaps?.observe(el, { childList: true });
    el.addEventListener('scroll', measure, { passive: true });
    return () => {
      sizes?.disconnect();
      swaps?.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, []);
  // The newest month: placed once the box really scrolls (its overflow is on by then).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !shouldPlaceAtEnd(startAtEnd, placed.current, edges)) return;
    el.scrollLeft = endScrollLeft(el.scrollWidth, el.clientWidth);
    placed.current = true;
  }, [startAtEnd, edges]);
  return (
    <div
      className={`scroll-x-wrap${room ? ' room' : ''}`}
      data-scrolls={edges.overflows ? '' : undefined}
      data-more-left={edges.left ? '' : undefined}
      data-more-right={edges.right ? '' : undefined}
      hidden={hidden}
    >
      <div ref={box} className="scroll-x" {...regionProps(edges, label, focused)} onFocus={(e) => e.target === e.currentTarget && setFocused(true)} onBlur={(e) => e.target === e.currentTarget && setFocused(false)}>
        {children}
      </div>
    </div>
  );
}
