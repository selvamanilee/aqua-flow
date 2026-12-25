'use client';
import { Button, Empty, Failure, invalidate, Loader, PageHead, SavedNotice, Status, useApi, useDesk } from '@aquaflow/ui';
import { useState } from 'react';
import { AddressForm, Place } from '../../address';
import { Mine } from '../../shell';
import { useShop } from '../../state';
function Addresses() {
  const { data, error, loading, savedAt, reload } = useApi<any[]>('/customers/me/addresses', undefined, { offline: true }); const { ask, toast } = useDesk(); const { send } = useShop(); const [form, setForm] = useState<{ edit?: any } | null>(null);
  const change = async (text: string, method: 'PATCH' | 'DELETE', a: any, body?: object) => { try { if ((await send(text, method, `/customers/me/addresses/${a.id}`, body)) === 'sent') { invalidate('/customers/me/addresses'); await reload(); toast(text); } } catch (e) { toast('Not changed', 'bad', (e as Error).message); } };
  return <><PageHead title="Addresses" actions={<Button tone="primary" icon="pi-plus" onClick={() => setForm({})}>Add address</Button>} /><SavedNotice at={savedAt} />{loading ? <Loader>Opening your addresses</Loader> : error ? <Failure error={error} retry={reload} /> : !data?.length ? <div className="panel"><Empty title="No address yet" action={<Button tone="primary" onClick={() => setForm({})}>Add address</Button>}>Add where the water should go.</Empty></div> : <ul className="grid gap-4 sm:grid-cols-2">{data.map((a) => <li key={a.id} className="panel flex flex-col px-5 py-4"><h2 className="mb-1.5 flex items-center gap-3 text-[1.125rem]">{a.label}{a.isDefault && <Status value="ACTIVE">Used first</Status>}</h2><div className="flex-1"><Place a={a} /></div><div className="mt-4 flex flex-wrap gap-2"><Button size="sm" onClick={() => setForm({ edit: a })}>Change</Button>{!a.isDefault && <Button size="sm" onClick={() => void change(`${a.label} is used first`, 'PATCH', a, { isDefault: true })}>Use first</Button>}<Button size="sm" tone="danger-quiet" onClick={async () => { if (await ask({ title: `Remove ${a.label}?`, body: 'Orders and subscriptions that already use it are not changed.', action: 'Remove address', danger: true })) void change(`${a.label} removed`, 'DELETE', a); }}>Remove</Button></div></li>)}</ul>}
    <AddressForm key={form?.edit?.id ?? 'new'} open={!!form} edit={form?.edit} onClose={() => setForm(null)} onSaved={() => void reload()} /></>;
}
export default function Page() { return <Mine><Addresses /></Mine>; }
