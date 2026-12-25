import { AquaClient } from '@aquaflow/api-client';
import { SessionProvider, useSession } from '@aquaflow/auth';
import type { Permission, SessionTenant } from '@aquaflow/types';
import { AnekLatin_400Regular } from '@expo-google-fonts/anek-latin/400Regular';
import { AnekLatin_500Medium } from '@expo-google-fonts/anek-latin/500Medium';
import { AnekLatin_600SemiBold } from '@expo-google-fonts/anek-latin/600SemiBold';
import { AnekLatin_700Bold } from '@expo-google-fonts/anek-latin/700Bold';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Button, Empty, Loading, Toast } from './bits';
import { addressIsSafe, API_URL } from './config';
import { lastBusiness, PreferencesProvider } from './preferences';
import { SignIn } from './screens/sign-in';
import { useColors } from './theme';
import { createVault, tokenStore } from './vault';
import { WorkProvider } from './work';

export interface MobileApp { /** Shown on the first screen. */ product: string; welcome: string; /** What someone must be allowed to do to use this app at all. */ needs: Permission; nobody: string; /** Where a new user has to be added. */ earnings: string; bank: (id: string) => string }
const AppContext = createContext<MobileApp | null>(null);
export function useApp(): MobileApp { const v = useContext(AppContext); if (!v) throw new Error('MobileRoot is missing'); return v; }
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export function MobileRoot({ app, children }: { app: MobileApp; children: ReactNode }) {
  const [fonts, problem] = useFonts({ AnekLatin_400Regular, AnekLatin_500Medium, AnekLatin_600SemiBold, AnekLatin_700Bold });
  const expired = useRef<() => void>(() => undefined); const ready = fonts || !!problem;
  const [parts] = useState(() => ({ client: new AquaClient({ baseUrl: API_URL, scope: 'tenant', tokenStore, onSessionExpired: () => expired.current() }), store: createVault() }));
  const accept = useCallback((t: SessionTenant) => t.permissions.includes(app.needs), [app.needs]);
  if (!ready) return null;
  if (!addressIsSafe(API_URL, __DEV__)) return <SafeAreaProvider><PreferencesProvider><Blank><Empty icon="lock-open" title="This copy of the app is not set up correctly" text="It would connect without encryption. Install the app again from your company." /></Blank></PreferencesProvider></SafeAreaProvider>;
  return (
    <SafeAreaProvider><PreferencesProvider><AppContext.Provider value={app}>
      <SessionProvider client={parts.client} store={parts.store} acceptTenant={accept} preference={lastBusiness} keepUnsent><Expiry handler={expired} /><Gate>{children}</Gate></SessionProvider>
    </AppContext.Provider></PreferencesProvider></SafeAreaProvider>
  );
}
function Expiry({ handler }: { handler: React.RefObject<() => void> }) { const { reload } = useSession(); useEffect(() => { handler.current = () => void reload(); }, [handler, reload]); return null; }
const Blank = ({ children }: { children: ReactNode }) => { const c = useColors(); useEffect(() => { void SplashScreen.hideAsync().catch(() => undefined); }, []); return <View style={{ flex: 1, backgroundColor: c.page, justifyContent: 'center' }}>{children}</View>; };

function Gate({ children }: { children: ReactNode }) {
  const { status, session, tenant, permissions, logout } = useSession(); const app = useApp(); const { needs } = app;
  useEffect(() => { if (status !== 'loading') void SplashScreen.hideAsync().catch(() => undefined); }, [status]);
  if (status === 'loading') return <Blank><Loading /></Blank>;
  if (status === 'anonymous' || !session) return <><StatusBar style="light" /><SignIn /></>;
  if (!tenant || !permissions.has(needs)) return <Blank><Empty icon="person-circle" title={app.nobody} text={`You are signed in as ${session.user.fullName}. Ask your company to add you, or sign in with another account.`}><Button title="Sign out" kind="secondary" onPress={logout} style={{ marginTop: 16 }} /></Empty></Blank>;
  return <WorkProvider key={`${session.user.id}:${tenant.id}`}><StatusBar style="light" />{children}<Toast /></WorkProvider>;
}
