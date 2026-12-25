import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

/** Harmless choices only (theme, last business). Tokens are in the secure store and customer data in the encrypted database. */
export type ThemeChoice = 'system' | 'light' | 'dark';
interface Preferences { theme: ThemeChoice; setTheme(t: ThemeChoice): void }
const Context = createContext<Preferences>({ theme: 'system', setTheme: () => undefined });
export const usePreferences = (): Preferences => useContext(Context);
const THEME = 'aquaflow.theme';

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [theme, keep] = useState<ThemeChoice>('system');
  useEffect(() => { AsyncStorage.getItem(THEME).then((v) => { if (v === 'light' || v === 'dark') keep(v); }).catch(() => undefined); }, []);
  const setTheme = useCallback((t: ThemeChoice) => { keep(t); void AsyncStorage.setItem(THEME, t).catch(() => undefined); }, []);
  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export const lastBusiness = { get: (key: string) => AsyncStorage.getItem(`aquaflow.${key}`), set: (key: string, value: string) => void AsyncStorage.setItem(`aquaflow.${key}`, value).catch(() => undefined) };
