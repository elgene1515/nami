// Stage 5: the frame of the sign-in, create-account, confirm and reset
// screens, the same as the web's (apps/web/src/screens/Auth.tsx, .auth-frame).
// Two pieces with a small, even gap between them that together make one
// rounded rectangle, with no teeth:
// - the logo piece, a rounded rectangle in the upper-right corner with the
//   wordmark N<logo>MI;
// - the form, a rounded L-shape around it (its inner corner rounded too).
// Drawn with react-native-svg from the measured size; on a narrow phone the
// logo piece gets smaller and stays upper right.
// Final look: the logo piece starts logo-sized and widens while the wordmark
// plays (once when the screen opens, again on a tap; wide and still with
// reduced motion). The notch and the title's room follow its width.
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { LOGO_RATIO, Wordmark, useWordmarkMotion } from './logo';
import { useTheme } from './theme';
import { logoAloneWidth, pieceWidthAt } from './wordmark-motion';

/** Outer corners, the smaller corners, and the gap between the pieces. */
export const FRAME = { outer: 20, inner: 12, gap: 8 } as const;

/** The logo piece's size for a frame this wide (smaller on a narrow phone). */
export function logoPiece(width: number): { w: number; h: number } {
  if (width < 330) return { w: Math.round(Math.min(150, width * 0.44)), h: 60 };
  return { w: Math.round(Math.min(190, width * 0.42)), h: 72 };
}

/**
 * The two outlines for a frame of w x h (in points): the L-shaped form and
 * the logo piece. All corners are round: R outside, r at the pieces' other
 * corners; the L's inside corner has r + g around the same centre as the
 * logo piece's corner, so the gap g stays even around the bend (as on the
 * web, styles.css .auth-frame).
 */
export function framePaths(w: number, h: number, piece: { w: number; h: number }, f: { outer: number; inner: number; gap: number } = FRAME) {
  const R = f.outer;
  const r = f.inner;
  const X = w - piece.w - f.gap; // the right edge of the L's top arm
  const Y = piece.h + f.gap; // the top of the L's full-width part
  const i = r + f.gap; // the L's inside corner
  const form = [
    `M${R} 0`,
    `H${X - r}`,
    `A${r} ${r} 0 0 1 ${X} ${r}`,
    `V${Y - i}`,
    `A${i} ${i} 0 0 0 ${X + i} ${Y}`,
    `H${w - r}`,
    `A${r} ${r} 0 0 1 ${w} ${Y + r}`,
    `V${h - R}`,
    `A${R} ${R} 0 0 1 ${w - R} ${h}`,
    `H${R}`,
    `A${R} ${R} 0 0 1 0 ${h - R}`,
    `V${R}`,
    `A${R} ${R} 0 0 1 ${R} 0`,
    'Z',
  ].join('');
  const x0 = w - piece.w;
  const logo = [
    `M${x0 + r} 0`,
    `H${w - R}`,
    `A${R} ${R} 0 0 1 ${w} ${R}`,
    `V${piece.h - r}`,
    `A${r} ${r} 0 0 1 ${w - r} ${piece.h}`,
    `H${x0 + r}`,
    `A${r} ${r} 0 0 1 ${x0} ${piece.h - r}`,
    `V${r}`,
    `A${r} ${r} 0 0 1 ${x0 + r} 0`,
    'Z',
  ].join('');
  return { form, logo, armRight: X, bodyTop: Y };
}

export function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  const { c } = useTheme();
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!size || Math.abs(size.w - width) > 0.5 || Math.abs(size.h - height) > 0.5) setSize({ w: width, h: height });
  };
  const motion = useWordmarkMotion();
  // The animation's value as a number for the outline (the notch); the piece itself is an Animated.View.
  const [p, setP] = useState(0);
  useEffect(() => {
    const id = motion.progress.addListener(({ value }) => setP(value));
    return () => motion.progress.removeListener(id);
  }, [motion.progress]);
  const open = logoPiece(size?.w ?? 360);
  const wordmarkSize = open.h < 70 ? 26 : 32;
  const logoW = logoAloneWidth(Math.round(wordmarkSize * 0.72), LOGO_RATIO, open);
  const piece = { w: pieceWidthAt(logoW, open.w, p), h: open.h };
  // The outline waits until the reduced-motion setting is known, so it never jumps from narrow to wide.
  const paths = size && motion.known ? framePaths(size.w - 1, size.h - 1, piece) : null;
  const pad = 16;
  return (
    <View onLayout={onLayout} style={{ position: 'relative' }}>
      {paths ? (
        <Svg width={size!.w} height={size!.h} style={{ position: 'absolute', left: 0, top: 0 }} accessibilityElementsHidden importantForAccessibility="no">
          <Path d={paths.form} fill={c.panel} stroke={c.line} strokeWidth={1} transform="translate(0.5 0.5)" />
          <Path d={paths.logo} fill={c.panel} stroke={c.line} strokeWidth={1} transform="translate(0.5 0.5)" />
        </Svg>
      ) : null}
      {/* The piece's width follows the animation directly, in step with the letters. */}
      <Animated.View
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          width: motion.progress.interpolate({ inputRange: [0, 1], outputRange: [logoW, open.w], extrapolate: 'clamp' }),
          height: piece.h,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        <Wordmark size={wordmarkSize} color={c.accent} motion={motion} />
      </Animated.View>
      {/* The top arm, beside the logo piece: the screen's title. It keeps the room of the wide piece (open.w),
          so the widening piece never covers it and it never re-wraps while the piece moves. */}
      <View style={{ minHeight: piece.h + FRAME.gap, paddingLeft: pad, paddingRight: open.w + FRAME.gap + 8, paddingTop: 14, justifyContent: 'center' }}>
        <Text style={{ color: c.text, fontSize: 22, fontWeight: '700' }} accessibilityRole="header">
          {title}
        </Text>
      </View>
      <View style={{ padding: pad, paddingTop: 10 }}>{children}</View>
    </View>
  );
}
