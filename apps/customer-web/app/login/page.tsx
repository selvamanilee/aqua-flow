import { AuthPages } from '../auth';
export const metadata = { title: 'Sign in', robots: { index: false } };
export default function Page() { return <AuthPages kind="login" />; }
