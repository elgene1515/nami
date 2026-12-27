// Sections that can be folded away and stay that way on this browser (stage 4
// polish: the wallet list and each chart on Wallets). The rules for the
// stored value are shared with the phone (packages/shared/src/folds.ts).
import { FOLDS_KEY, foldsText, isFolded, parseFolds, withFold, type Folds } from '@nami/shared';
import { useState, type ReactNode } from 'react';

type FoldStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** The stored folds; a browser that blocks storage reads as "nothing folded". */
export function loadFolds(storage: FoldStorage | null): Folds {
  try {
    return parseFolds(storage?.getItem(FOLDS_KEY));
  } catch {
    return {};
  }
}

/** Saves one section's state; when the browser cannot store it, it lasts for this page only. */
export function storeFold(storage: FoldStorage | null, folds: Folds, id: string, folded: boolean): Folds {
  const next = withFold(folds, id, folded);
  if (next !== folds) {
    try {
      storage?.setItem(FOLDS_KEY, foldsText(next));
    } catch {
      /* private mode or full: kept in memory below */
    }
  }
  return next;
}

function storage(): FoldStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// One copy for the page, so every section sees the others' changes.
let current: Folds | null = null;
const folds = () => (current ??= loadFolds(storage()));

/** Open unless this browser remembers it folded; the setter remembers the choice. */
export function useFold(id: string): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => !isFolded(folds(), id));
  const change = (next: boolean) => {
    setOpen(next);
    current = storeFold(storage(), folds(), id, !next);
  };
  return [open, change];
}

/**
 * A section with its title as the switch (a native <details>, so the keyboard
 * and screen readers know it). The content is always drawn and the closed
 * <details> hides it, so opening never shows an empty card for a moment.
 */
export function Fold({ id, title, extra, className, children }: { id: string; title: ReactNode; extra?: ReactNode; className?: string; children: ReactNode }) {
  const [open, setOpen] = useFold(id);
  return (
    <details
      className={`fold ${className ?? ''}`}
      open={open}
      onToggle={(e) => {
        const now = e.currentTarget.open;
        if (now !== open) setOpen(now);
      }}
    >
      {/* A heading may sit directly in <summary>, not inside a <span>. */}
      <summary>
        {title}
        {extra ? <span className="fold-extra">{extra}</span> : null}
      </summary>
      {children}
    </details>
  );
}
