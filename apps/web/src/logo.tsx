// Nami's logo on the web: the user's picture with its white background taken
// away (public/nami.png, made by "npm run icons -w apps/mobile" from
// public/nami-original.png; README "The logo").
// Stage 5: in dark mode, public/nami-dark.png, the same picture with a faint
// light outer edge on a margin of DARK_EDGE_PAD of its height (made by the
// same script). Both pictures are in the page and CSS shows the one for the
// theme (:root[data-theme]), so a theme change never waits for a download or
// flashes the wrong one. The dark one is drawn larger by its margin and
// pulled back, so the logo keeps its size and place. And the wordmark
// N<logo>MI.

/** Same value as DARK_EDGE_PAD in apps/mobile/scripts/logo-image.mjs (apps/mobile/test/logo.test.ts checks it). */
export const DARK_EDGE_PAD = 0.06;

/**
 * The logo at `size` px high (its width follows the picture), or at the
 * height CSS gives .logo when no size is given (the wordmark). Decorative
 * unless `label` is given.
 */
export function Logo({ size, label }: { size?: number; label?: string }) {
  const pad = size === undefined ? undefined : size * DARK_EDGE_PAD;
  return (
    <span
      className="logo"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={size === undefined ? undefined : { height: size }}
    >
      <img className="logo-light" src="/nami.png" alt="" draggable={false} style={size === undefined ? undefined : { height: size }} />
      <img
        className="logo-dark"
        src="/nami-dark.png"
        alt=""
        draggable={false}
        style={pad === undefined || size === undefined ? undefined : { height: size + 2 * pad, margin: -pad }}
      />
    </span>
  );
}

/**
 * The wordmark N<logo>MI: the logo stands in for the letter A, as tall as the
 * capital letters, standing on the baseline (styles.css .wordmark). Read out
 * as "NAMI".
 * `expandable` (final look, the sign-in pages' logo piece): the logo only, and
 * N and MI slide and fade in on hover or keyboard focus (styles.css
 * .wordmark.expandable; all at once with reduced motion). It can take focus,
 * but it is not a link.
 */
export function Wordmark({ expandable = false }: { expandable?: boolean }) {
  return (
    <span className={expandable ? 'wordmark expandable' : 'wordmark'} role="img" aria-label="NAMI" tabIndex={expandable ? 0 : undefined}>
      <span className="wm-n" aria-hidden="true">
        N
      </span>
      <Logo />
      <span className="wm-mi" aria-hidden="true">
        MI
      </span>
    </span>
  );
}
