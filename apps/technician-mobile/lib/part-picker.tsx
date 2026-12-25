import { Empty, Field, Loading, Notice, Row, Rows, T, useColors, useData } from '@aquaflow/mobile';
import { rupees } from '@aquaflow/shared';
import { useEffect, useState } from 'react';
import type { Part } from './job';

export function PartPicker({ ticketId, onPick }: { ticketId: string; onPick: (p: Part) => void }) {
  const c = useColors(); const [text, setText] = useState(''); const [q, setQ] = useState(''); useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const { data, error } = useData<{ data: Part[] }>(`/service-tickets/${ticketId}/parts`, { pageSize: 50, q });
  return (
    <>
      <Field label="Search parts" value={text} onChange={setText} autoCorrect={false} placeholder="Name or code" />
      {!data ? (error ? <Notice tone="bad" title="The parts could not be loaded" text={error.message} /> : <Loading />) : !data.data.length ? <Empty icon="cube-outline" title="No part found" text="Ask your company to add it to its products." />
        : <Rows>{data.data.map((p) => <Row key={p.id} title={p.productName} text={`${p.name}, ${p.available > 0 ? `${p.available} in stock` : 'none in stock'}`} right={<T v="small" color={c.ink2}>{p.unitPrice ? rupees(p.unitPrice) : ''}</T>} onPress={() => onPick(p)} />)}</Rows>}
    </>
  );
}
