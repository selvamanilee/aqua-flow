import { useColorScheme } from 'react-native';
import { usePreferences } from './preferences';

/** The same wet stone, white kolam and clear water as the web apps. Every colour has a job; see packages/ui/src/theme.css. */
const light = {
  stone: '#123f47', stone2: '#1b525b', kolam: '#f4fbfa', kolamDim: '#8fb0b4', turmeric: '#e0a100',
  page: '#f3f7f7', panel: '#ffffff', sunk: '#e8f0f0', line: '#d3e0e1', lineStrong: '#9db6b8',
  ink: '#0f2b31', ink2: '#47646a', ink3: '#567076', water: '#0b6c9c', waterStrong: '#085479', waterWash: '#e2f0f7', onWater: '#ffffff',
  good: '#17714a', goodWash: '#e0f2e9', warn: '#8a5a00', warnWash: '#fbf0d3', bad: '#b3261e', badWash: '#fbe7e5', onBad: '#ffffff',
};
export type Palette = typeof light;
const dark: Palette = {
  stone: '#0c2a30', stone2: '#174149', kolam: '#f4fbfa', kolamDim: '#6d9095', turmeric: '#e0a100',
  page: '#0b1f24', panel: '#10282e', sunk: '#17343b', line: '#24454c', lineStrong: '#47696f',
  ink: '#e6f1f1', ink2: '#a9c1c4', ink3: '#8aa5a9', water: '#63b8df', waterStrong: '#8fcfec', waterWash: '#143c4a', onWater: '#06222b',
  good: '#6fcf9e', goodWash: '#143a2c', warn: '#f0c14d', warnWash: '#3b2f10', bad: '#ff9c92', badWash: '#43201d', onBad: '#2d0a07',
};
export const font = { regular: 'AnekLatin_400Regular', medium: 'AnekLatin_500Medium', semibold: 'AnekLatin_600SemiBold', bold: 'AnekLatin_700Bold' } as const;

/** People read these screens at arm's length, in sunlight, with one hand free: nothing is smaller than 15 and targets are at least 48 high. */
export const type = {
  title: { fontFamily: font.semibold, fontSize: 28, lineHeight: 32, letterSpacing: -0.3 },
  head: { fontFamily: font.semibold, fontSize: 20, lineHeight: 25 },
  strong: { fontFamily: font.semibold, fontSize: 17, lineHeight: 24 },
  body: { fontFamily: font.regular, fontSize: 17, lineHeight: 24 },
  small: { fontFamily: font.regular, fontSize: 15, lineHeight: 20 },
  smallStrong: { fontFamily: font.semibold, fontSize: 15, lineHeight: 20 },
  figure: { fontFamily: font.semibold, fontSize: 36, lineHeight: 40, letterSpacing: -0.5 },
} as const;

export function useScheme(): 'light' | 'dark' { const system = useColorScheme(); const { theme } = usePreferences(); return theme === 'system' ? (system === 'dark' ? 'dark' : 'light') : theme; }
export function useColors(): Palette { return useScheme() === 'dark' ? dark : light; }
