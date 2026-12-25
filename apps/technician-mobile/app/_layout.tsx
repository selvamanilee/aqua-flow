import { MobileApp, MobileRoot } from '@aquaflow/mobile';
import { Stack } from 'expo-router';

const app: MobileApp = {
  product: 'Technician', welcome: 'Your jobs, what each customer agreed to and what you earned.', needs: 'services.execute', nobody: 'You are not a technician yet',
  earnings: '/technicians/me/earnings', bank: (id) => `/technicians/${id}/bank`,
};
export default function Layout() { return <MobileRoot app={app}><Stack screenOptions={{ headerShown: false }} /></MobileRoot>; }
