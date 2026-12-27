// Light and dark colours: the same tokens as the web (packages/shared/src/design.ts).
// "System default" follows the phone's setting live (useColorScheme; app.json
// has userInterfaceStyle "automatic").
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { CHART_DARK, CHART_LIGHT, DARK, LIGHT, RADIUS, RADIUS_SM, type Colors } from '@nami/shared/design';
import type { ThemeChoice } from './theme-choice';

export { THEME_CHOICES, isThemeChoice, type ThemeChoice } from './theme-choice';

// Colour, radius and chart tokens come from the shared design file (stage 4).
export { DARK, LIGHT, RADIUS, RADIUS_SM, type Colors };

/** Which look to use: the stored choice, or the phone's setting for "System default". */
export function resolveScheme(choice: ThemeChoice, system: string | null | undefined): 'light' | 'dark' {
  if (choice === 'light' || choice === 'dark') return choice;
  return system === 'dark' ? 'dark' : 'light';
}

interface ThemeValue {
  choice: ThemeChoice;
  setChoice: (c: ThemeChoice) => void;
  scheme: 'light' | 'dark';
  c: Colors;
  /** chart colours in their fixed order */
  chart: readonly string[];
}

const ThemeContext = createContext<ThemeValue | null>(null);

export function ThemeProvider({ choice, setChoice, children }: { choice: ThemeChoice; setChoice: (c: ThemeChoice) => void; children: ReactNode }) {
  const system = useColorScheme();
  const value = useMemo(() => {
    const scheme = resolveScheme(choice, system);
    return { choice, setChoice, scheme, c: scheme === 'dark' ? DARK : LIGHT, chart: scheme === 'dark' ? CHART_DARK : CHART_LIGHT };
  }, [choice, setChoice, system]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const t = useContext(ThemeContext);
  if (!t) throw new Error('useTheme outside ThemeProvider');
  return t;
}
