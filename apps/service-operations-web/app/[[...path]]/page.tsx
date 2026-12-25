import { Suspense } from 'react';
import { App } from '../app';

/** One route for the whole console. The screen registry in app.tsx decides what an address shows. */
export default function Page() { return <Suspense><App /></Suspense>; }
