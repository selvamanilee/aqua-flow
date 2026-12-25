'use client';
import { Button, Empty } from '@aquaflow/ui';
export default function ErrorPage({ reset }: { reset: () => void }) { return <div className="py-16"><Empty title="This page did not open" action={<Button tone="primary" onClick={reset}>Try again</Button>}>Something went wrong on our side. Your cart is safe.</Empty></div>; }
