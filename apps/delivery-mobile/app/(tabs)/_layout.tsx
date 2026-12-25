import { tab, Tracker, useData, useTabBar, useWork } from '@aquaflow/mobile';
import { Tabs } from 'expo-router';
import { Delivery, OPEN_QUERY, withSteps } from '../../lib/delivery';

export default function Layout() {
  const bar = useTabBar(); const { data } = useData<{ data: Delivery[] }>('/deliveries/mine', OPEN_QUERY);
  return (
    <>
      <Underway deliveries={data?.data ?? []} />
      <Tabs screenOptions={bar}>
        <Tabs.Screen name="index" options={tab('Stops', 'water', 'water-outline')} />
        <Tabs.Screen name="earnings" options={tab('Earnings', 'wallet', 'wallet-outline')} />
        <Tabs.Screen name="account" options={tab('Account', 'person', 'person-outline')} />
      </Tabs>
    </>
  );
}
/** Only deliveries that the server knows to be on the road share a position. */
function Underway({ deliveries }: { deliveries: Delivery[] }) { const { waiting } = useWork(); return <Tracker deliveries={deliveries.filter((d) => d.status === 'OUT_FOR_DELIVERY' && withSteps(d, waiting).status === 'OUT_FOR_DELIVERY').map((d) => d.id)} />; }
