// Nami's logo on the phone: the user's picture with its white background taken
// away (assets/logo.png, made by "npm run icons -w apps/mobile";
// README "The logo"). Stage 5: in dark mode, assets/logo-dark.png, the same
// picture with a faint light outer edge on a margin of DARK_EDGE_PAD of its
// height; it is drawn larger by that margin and pulled back, so the logo
// keeps its size and place. And the wordmark N<logo>MI.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, Pressable, Text, View } from 'react-native';
import { useTheme } from './theme';
import { LETTER_SLIDE, LOGO_ALONE_SCALE, WORDMARK_DELAY_MS, WORDMARK_MS, logoShift, wordmarkStart } from './wordmark-motion';

const SOURCE = require('../../assets/logo.png') as number;
const DARK_SOURCE = require('../../assets/logo-dark.png') as number;
/** Same value as DARK_EDGE_PAD in scripts/logo-image.mjs (test/logo.test.ts checks it). */
export const DARK_EDGE_PAD = 0.06;
/** Width / height of the picture, from the bundled file (the logo is wider than tall). */
const shape = Image.resolveAssetSource(SOURCE);
const pictureWidth = shape?.width ?? 0;
const pictureHeight = shape?.height ?? 0;
const RATIO = pictureWidth > 0 && pictureHeight > 0 ? pictureWidth / pictureHeight : 1;
/** The dark picture's margin as a share of the logo's height, from the files (the script rounds it to whole pixels). */
const darkShape = Image.resolveAssetSource(DARK_SOURCE);
const DARK_PAD = darkShape?.height && pictureHeight > 0 ? (darkShape.height - pictureHeight) / 2 / pictureHeight : DARK_EDGE_PAD;

/** The logo at this height; decorative (the name NAMI stands next to it). */
export function Logo({ size = 40 }: { size?: number }) {
  const { scheme } = useTheme();
  const width = Math.round(size * RATIO);
  if (scheme === 'dark') {
    const pad = size * DARK_PAD;
    return (
      <View style={{ width, height: size }} accessibilityElementsHidden importantForAccessibility="no">
        <Image
          source={DARK_SOURCE}
          style={{ position: 'absolute', left: -pad, top: -pad, width: width + 2 * pad, height: size + 2 * pad }}
          resizeMode="contain"
        />
      </View>
    );
  }
  return (
    <Image
      source={SOURCE}
      style={{ width, height: size }}
      resizeMode="contain"
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}

/**
 * Final look: the sign-in screens' logo animation, shared by the wordmark and
 * the logo piece around it (ui/authframe.tsx), so the piece widens as N and
 * MI come in. `progress` goes from 0 (the logo alone) to 1 (N<logo>MI): once
 * when the screen opens, again on a tap (`replay`). With reduced motion it
 * is 1 at once, still. Nothing shows until that setting is known (`known`),
 * so a still wordmark never jumps. Driven in JavaScript (not the native
 * driver), because the piece's width follows the same value.
 */
export function useWordmarkMotion(): { progress: Animated.Value; known: boolean; replay: () => void } {
  const progress = useRef(new Animated.Value(0)).current;
  const reduceMotion = useRef(false);
  const [known, setKnown] = useState(false);

  const run = useCallback(
    (delay: number) => {
      progress.setValue(0);
      Animated.timing(progress, { toValue: 1, duration: WORDMARK_MS, delay, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    },
    [progress],
  );

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then(
      (on) => {
        if (!alive) return;
        reduceMotion.current = on;
        const start = wordmarkStart(on);
        if (start.animate) run(WORDMARK_DELAY_MS);
        else progress.setValue(start.from);
        setKnown(true);
      },
      // Not known: show the whole wordmark, still.
      () => {
        if (!alive) return;
        progress.setValue(1);
        setKnown(true);
      },
    );
    // Reduced motion switched on while the screen is open: the whole wordmark at once, and taps no longer animate.
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (on) => {
      reduceMotion.current = on;
      if (on) {
        progress.stopAnimation();
        progress.setValue(1);
      }
    });
    return () => {
      alive = false;
      sub.remove();
      progress.stopAnimation();
    };
  }, [progress, run]);

  const replay = useCallback(() => (reduceMotion.current ? progress.setValue(1) : run(0)), [progress, run]);
  // The same object while nothing changes, so the wordmark does not draw again on every frame of the frame's outline.
  return useMemo(() => ({ progress, known, replay }), [progress, known, replay]);
}

/** Width / height of the logo picture (for the logo piece's width with the logo alone). */
export const LOGO_RATIO = RATIO;

/**
 * Stage 5: the wordmark N<logo>MI. The logo stands in for the letter A, as
 * tall as the capital letters; read out as "NAMI".
 * Final look (the sign-in screens' logo piece): it follows `motion`
 * (useWordmarkMotion): at 0 the logo alone, larger and centred, with N and MI
 * hidden; at 1 N<logo>MI. A tap on it replays the animation.
 */
export const Wordmark = memo(function Wordmark({ size = 30, color, motion }: { size?: number; color: string; motion: ReturnType<typeof useWordmarkMotion> }) {
  // A capital letter is about 0.72 of the font size in the system fonts.
  const cap = Math.round(size * 0.72);
  const { progress, known, replay } = motion;
  const [widths, setWidths] = useState({ n: 0, mi: 0 });
  const slideIn = (from: number) => ({
    opacity: progress,
    transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) }],
  });
  const letter = { color, fontSize: size, fontWeight: '800' as const, letterSpacing: 1 };
  const shift = logoShift(widths.n, widths.mi);
  return (
    <Pressable onPress={replay} hitSlop={10} accessible accessibilityRole="button" accessibilityLabel="NAMI" accessibilityHint="Plays the logo animation again">
      <View style={{ flexDirection: 'row', alignItems: 'center', opacity: known ? 1 : 0 }}>
        <Animated.Text
          style={[letter, slideIn(size * LETTER_SLIDE)]}
          importantForAccessibility="no"
          onLayout={(e) => {
            const n = e.nativeEvent.layout.width;
            setWidths((w) => (Math.abs(w.n - n) < 0.5 ? w : { ...w, n }));
          }}
        >
          N
        </Animated.Text>
        <Animated.View
          style={{
            marginHorizontal: Math.round(size * 0.04),
            marginTop: Math.round(size * 0.06),
            transform: [
              { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [shift, 0] }) },
              { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [LOGO_ALONE_SCALE, 1] }) },
            ],
          }}
        >
          <Logo size={cap} />
        </Animated.View>
        <Animated.Text
          style={[letter, slideIn(-size * LETTER_SLIDE)]}
          importantForAccessibility="no"
          onLayout={(e) => {
            const mi = e.nativeEvent.layout.width;
            setWidths((w) => (Math.abs(w.mi - mi) < 0.5 ? w : { ...w, mi }));
          }}
        >
          MI
        </Animated.Text>
      </View>
    </Pressable>
  );
});

/**
 * The menu's brand (2026-12-26): the full wordmark N<logo>MI, always whole and
 * still (no animation, no tap), like the web header; read out as "NAMI". The
 * same proportions as Wordmark: the logo a capital letter high, standing in
 * for the A; the dark-mode picture in the dark theme (Logo).
 */
export function Brand({ color, size = 24 }: { color: string; size?: number }) {
  const cap = Math.round(size * 0.72);
  const letter = { color, fontSize: size, fontWeight: '800' as const, letterSpacing: 1 };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }} accessible accessibilityRole="header" accessibilityLabel="NAMI">
      <Text style={letter} importantForAccessibility="no">
        N
      </Text>
      <View style={{ marginHorizontal: Math.round(size * 0.04), marginTop: Math.round(size * 0.06) }}>
        <Logo size={cap} />
      </View>
      <Text style={letter} importantForAccessibility="no">
        MI
      </Text>
    </View>
  );
}
