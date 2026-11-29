'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_THEME_CHOICE, THEME_STORAGE_KEY, applyTheme, isDarkModeEnabled, parseThemeChoice, readStoredTheme, resolveTheme, storeTheme,
  type ResolvedTheme, type ThemeChoice,
} from '@/lib/theme';

interface ThemeContextValue {
  /** `false` con el interruptor `NEXT_PUBLIC_DARK_MODE` apagado: no hay selector y el tema es siempre claro. */
  enabled: boolean;
  choice: ThemeChoice;
  resolved: ResolvedTheme;
  setChoice: (choice: ThemeChoice) => void;
}

const ThemeContext = createContext<ThemeContextValue>({ enabled: false, choice: DEFAULT_THEME_CHOICE, resolved: 'light', setChoice: () => undefined });

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

const DARK_QUERY = '(prefers-color-scheme: dark)';

/**
 * Mantiene la elección de tema (claro, oscuro, según el sistema). El tema inicial ya lo fijó el script de `<head>` (`themeInitScript`); aquí se lee la
 * elección guardada al montar, se reacciona a cambios del sistema operativo y de otras pestañas, y se aplica el cambio sin recargar.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const enabled = isDarkModeEnabled();
  const [choice, setChoiceState] = useState<ThemeChoice>(DEFAULT_THEME_CHOICE);
  const [systemDark, setSystemDark] = useState(false);
  const [ready, setReady] = useState(false); // hasta leer lo guardado no se toca el documento (lo fijó el script de <head>)

  useEffect(() => {
    if (!enabled) return;
    setChoiceState(readStoredTheme());
    const mq = window.matchMedia(DARK_QUERY);
    setSystemDark(mq.matches);
    setReady(true);
    const onSystem = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    const onStorage = (e: StorageEvent) => { if (e.key === THEME_STORAGE_KEY) setChoiceState(parseThemeChoice(e.newValue)); };
    mq.addEventListener('change', onSystem);
    window.addEventListener('storage', onStorage);
    return () => { mq.removeEventListener('change', onSystem); window.removeEventListener('storage', onStorage); };
  }, [enabled]);

  useEffect(() => {
    if (enabled && ready) applyTheme(choice, systemDark);
  }, [enabled, ready, choice, systemDark]);

  const setChoice = useCallback((next: ThemeChoice) => {
    storeTheme(next);
    setChoiceState(next);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({ enabled, choice, resolved: enabled ? resolveTheme(choice, systemDark) : 'light', setChoice }),
    [enabled, choice, systemDark, setChoice],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
