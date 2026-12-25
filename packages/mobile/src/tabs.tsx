import type { ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, IconName } from './bits';
import { type, useColors } from './theme';

/** The bar at the bottom looks the same in both apps. */
export function useTabBar() {
  const c = useColors(); const { bottom } = useSafeAreaInsets();
  return { headerShown: false, tabBarActiveTintColor: c.water, tabBarInactiveTintColor: c.ink2, tabBarLabelStyle: { ...type.smallStrong, lineHeight: 18 }, tabBarStyle: { backgroundColor: c.panel, borderTopColor: c.line, height: 60 + bottom, paddingTop: 4 } } as const;
}
export const tab = (title: string, on: IconName, off: IconName) => ({ title, tabBarIcon: ({ focused, color }: { focused: boolean; color: ColorValue }) => <Icon name={focused ? on : off} color={color as string} size={26} /> });
