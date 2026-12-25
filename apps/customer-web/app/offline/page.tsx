import { Empty, LinkButton } from '@aquaflow/ui';
export const metadata = { title: 'You are offline', robots: { index: false } };
export default function Offline() { return <div className="py-16"><Empty title="You are offline" action={<LinkButton href="/me" tone="primary">Open what is saved on this device</LinkButton>}>This page needs a connection. Orders, visits and addresses you opened before can still be read.</Empty></div>; }
