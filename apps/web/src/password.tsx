// A password or PIN box with an eye button that shows or hides what was typed
// (2026-12-28). Hidden at first, hidden again whenever its form is submitted
// (2026-12-29, so the browser still offers to save or update the password),
// and hidden whenever the box appears anew (a new screen or step). The eye
// never submits the form, never takes the focus from the box and keeps the
// cursor where it was. Its words say the state ("Show password" / "Hide
// password"), as on the phone. Autofill and password managers see the same
// box as before: id, autoComplete, inputMode and the rest are passed on unchanged.
import { passwordEyeLabel } from '@nami/shared/design';
import { useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { Icon } from './charts';

/** The cursor of a box that has the focus, to put back after its type changes; null when it does not have the focus. */
export function caretOf(el: { selectionStart: number | null; selectionEnd: number | null } | null, focused: boolean): [number, number] | null {
  return el && focused && el.selectionStart !== null && el.selectionEnd !== null ? [el.selectionStart, el.selectionEnd] : null;
}

/**
 * Makes the box a password box again the moment its form is submitted. The
 * element's type changes at once, in a capture listener on the form, which
 * runs before React's onSubmit handlers (they bubble from the root; no form
 * here uses onSubmitCapture, which would run earlier) and before the browser
 * decides whether to offer saving the password. `keepCaret` runs first, while
 * the box still shows the text: a submit that fails keeps the value, and some
 * browsers move the cursor when the type changes (Garp, 2026-12-29). Then
 * `hide` brings the state along. A box already hidden is left alone. Returns
 * the clean-up. Nothing happens for a box outside a form.
 */
export function hideOnSubmit(
  input: { readonly form: EventTarget | null; type: string } | null,
  hide: () => void,
  keepCaret: () => void = () => undefined,
): () => void {
  const form = input?.form;
  if (!input || !form) return () => undefined;
  const onSubmit = () => {
    if (input.type === 'password') return;
    keepCaret();
    input.type = 'password';
    hide();
  };
  // { capture: true } on both sides (a bare `true` on removal is not read the same everywhere).
  form.addEventListener('submit', onSubmit, { capture: true });
  return () => form.removeEventListener('submit', onSubmit, { capture: true });
}

/** An `<input type="password">` with the eye inside it, on the right. Every other input prop works as before. */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [shown, setShown] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const caret = useRef<[number, number] | null>(null);

  /** Keeps the cursor while the box has the focus, before its type changes: the layout effect below puts it back. */
  const keepCaret = () => {
    const el = input.current;
    caret.current = caretOf(el, !!el && document.activeElement === el);
  };

  useEffect(() => hideOnSubmit(input.current, () => setShown(false), keepCaret), []);

  // Some browsers move the cursor when the type changes: put it back where it was.
  useLayoutEffect(() => {
    const el = input.current;
    const at = caret.current;
    caret.current = null;
    if (el && at && document.activeElement === el) el.setSelectionRange(at[0], at[1]);
  }, [shown]);

  function toggle() {
    keepCaret();
    setShown((s) => !s);
  }

  const label = passwordEyeLabel(shown, props.inputMode === 'numeric');
  return (
    <div className="password-box">
      <input {...props} ref={input} type={shown ? 'text' : 'password'} />
      <button
        type="button"
        className="password-eye"
        aria-label={label}
        title={label}
        // A click or tap on the eye leaves the focus, and so the cursor, in the box.
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggle}
      >
        <Icon name={shown ? 'eyeOff' : 'eye'} />
      </button>
    </div>
  );
}
