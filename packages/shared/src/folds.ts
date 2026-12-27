// Which sections of a screen are folded away (stage 4 polish: the wallet list
// and the charts on Wallets can be hidden or shown). Remembered per device,
// web and phone alike, as a small JSON object under FOLDS_KEY: section id ->
// true. Expanded is the default, so only folded sections are kept.
//
// Never throws: a missing, broken or odd value reads as "nothing folded",
// and the apps keep working if the device cannot store it.

export const FOLDS_KEY = 'nami.folds';

/** Section id -> folded. */
export type Folds = Readonly<Record<string, true>>;

/** Section ids look like "wallets.list": lower case, digits, dots and dashes. */
const ID_RE = /^[a-z][a-z0-9.-]{0,39}$/;
/** More than enough for every screen; a stored value can never grow without end. */
export const MAX_FOLDS = 40;

export function isFoldId(id: string): boolean {
  return ID_RE.test(id);
}

/** Whether a section is folded (own keys only: an id like "constructor" is not on every object). */
export function isFolded(folds: Folds, id: string): boolean {
  return Object.prototype.hasOwnProperty.call(folds, id) && folds[id] === true;
}

/**
 * Section ids of stage 5. The Wallets tab has two sections (the list and one
 * Charts section with By wallet and By type); the Transactions tab has its
 * Charts and its History.
 */
export const FOLD_IDS = {
  walletsList: 'wallets.list',
  walletsCharts: 'wallets.charts',
  transactionsCharts: 'transactions.charts',
  transactionsHistory: 'transactions.history',
} as const;

/**
 * Stage 4 folded the two Wallets charts one by one. Stage 5 has one Charts
 * section: it starts folded only when both old charts were folded (the user
 * hid all of them), and the old ids are dropped.
 */
export function migrateFolds(folds: Folds): Folds {
  const oldIds = ['wallets.by-wallet', 'wallets.by-type'];
  if (!oldIds.some((id) => isFolded(folds, id))) return folds;
  const out: Record<string, true> = {};
  for (const id of Object.keys(folds)) if (!oldIds.includes(id)) out[id] = true;
  if (oldIds.every((id) => isFolded(folds, id))) out[FOLD_IDS.walletsCharts] = true;
  return out;
}

/** Reads the stored text; anything unexpected is dropped; stage 4 ids are moved (migrateFolds). */
export function parseFolds(raw: string | null | undefined): Folds {
  if (!raw || raw.length > 4000) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, true> = {};
  for (const [id, folded] of Object.entries(value as Record<string, unknown>)) {
    if (folded === true && isFoldId(id) && Object.keys(out).length < MAX_FOLDS) out[id] = true;
  }
  return migrateFolds(out);
}

/** The folds with one section folded or unfolded (a bad id changes nothing). */
export function withFold(folds: Folds, id: string, folded: boolean): Folds {
  if (!isFoldId(id) || isFolded(folds, id) === folded) return folds;
  const next: Record<string, true> = { ...folds };
  if (folded) {
    if (Object.keys(next).length >= MAX_FOLDS) return folds;
    next[id] = true;
  } else {
    delete next[id];
  }
  return next;
}

/** The text to store. */
export function foldsText(folds: Folds): string {
  return JSON.stringify(folds);
}
