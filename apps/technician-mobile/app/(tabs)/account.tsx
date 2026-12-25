import { AccountScreen } from '@aquaflow/mobile';

export default function Account() { return <AccountScreen extra={[{ icon: 'calendar', title: 'When I can work', text: 'Mark hours in which you are away', to: '/availability' }]} />; }
