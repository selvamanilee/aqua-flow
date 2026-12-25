import { MobileApp, MobileRoot } from '@aquaflow/mobile';
import { Stack } from 'expo-router';

const app: MobileApp = {
  product: 'Rider', welcome: 'Your stops for today, the code from each customer and what you earned.', needs: 'deliveries.execute', nobody: 'You are not a delivery partner yet',
  earnings: '/deliveries/mine/earnings', bank: (id) => `/delivery-partners/${id}/bank`,
};
export default function Layout() { return <MobileRoot app={app}><Stack screenOptions={{ headerShown: false }} /></MobileRoot>; }
