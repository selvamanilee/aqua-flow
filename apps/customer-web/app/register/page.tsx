import { AuthPages } from '../auth';
export const metadata = { title: 'Create your account', robots: { index: false } };
export default function Page() { return <AuthPages kind="register" />; }
