'use client';
import { ResourceDetail } from '@aquaflow/ui';
import { platformScreens } from '@aquaflow/ui/screens';
import { useParams } from 'next/navigation';
import { Mine } from '../../../shell';
const mine = { ...platformScreens.disputes, path: '/support', title: 'Help', tabs: undefined };
export default function Page() { const { id } = useParams<{ id: string }>(); return <Mine><ResourceDetail resource={mine} id={id} /></Mine>; }
