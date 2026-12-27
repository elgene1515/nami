// The phone's sign-in screen keeps the server address under "Server settings"
// (final look, 2026-12-26). The address is saved on the phone after the first
// successful sign-in (AppContext.begin), so after that the part stays folded
// unless NAMI cannot be reached there.

/**
 * Whether "Server settings" shows open: the user's own tap if there was one
 * (`choice`), else open only when no address is saved yet or NAMI could not
 * be reached at it.
 */
export function serverSettingsOpen(o: { saved: string | null; unreachable: boolean; choice: boolean | null }): boolean {
  return o.choice ?? (o.saved === null || o.unreachable);
}
