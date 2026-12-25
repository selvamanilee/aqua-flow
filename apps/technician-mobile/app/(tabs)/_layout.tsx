import { tab, useTabBar } from '@aquaflow/mobile';
import { Tabs } from 'expo-router';

export default function Layout() {
  return (
    <Tabs screenOptions={useTabBar()}>
      <Tabs.Screen name="index" options={tab('Jobs', 'construct', 'construct-outline')} />
      <Tabs.Screen name="earnings" options={tab('Earnings', 'wallet', 'wallet-outline')} />
      <Tabs.Screen name="account" options={tab('Account', 'person', 'person-outline')} />
    </Tabs>
  );
}
