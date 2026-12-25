import { Empty, LinkButton } from '@aquaflow/ui';
export default function NotFound() { return <div className="py-16"><Empty title="We could not find this page" action={<LinkButton href="/shop" tone="primary">Go to the shop</LinkButton>}>It may have been removed, or the address is mistyped.</Empty></div>; }
