import { AuthPages } from '../auth';
export const metadata = { title: 'Reset your password', robots: { index: false } };
export default function Page() { return <AuthPages kind="forgot" />; }
