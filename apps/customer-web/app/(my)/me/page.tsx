'use client';
import { Dashboard } from '@aquaflow/ui';
import { Mine } from '../../shell';
export default function Page() { return <Mine><Dashboard photo="glass" intro="Your water, your jars and your purifier." known={() => true} quick={[{ href: '/shop', label: 'Order water', icon: 'pi-shopping-cart' }, { href: '/services', label: 'Book a visit', icon: 'pi-wrench' }]} /></Mine>; }
