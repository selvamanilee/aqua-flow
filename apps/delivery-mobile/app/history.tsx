import { Empty, Loading, Notice, Row, Rows, Screen, Tag, useData } from '@aquaflow/mobile';
import { shortDate } from '@aquaflow/shared';
import { useRouter } from 'expo-router';
import { Delivery, itemsOf } from '../lib/delivery';

export default function History() {
  const router = useRouter(); const { data, error, busy, reload } = useData<{ data: Delivery[] }>('/deliveries/mine', { pageSize: 100, sort: '-scheduledDate', filter_status: 'DELIVERED,FAILED,RETURNED,DECLINED,CANCELLED' });
  return (
    <Screen back title="Earlier deliveries" busy={busy} onRefresh={() => void reload()}>
      {!data ? (error ? <Notice tone="bad" title="Your deliveries could not be loaded" text={error.message} /> : <Loading />) : !data.data.length ? <Empty icon="file-tray-outline" title="Nothing here yet" text="Finished deliveries are kept here." />
        : <Rows>{data.data.map((d) => <Row key={d.id} title={`${d.vendorOrder.order.customer.name}, ${d.vendorOrder.order.shippingAddress.line1}`} text={`${shortDate(d.scheduledDate)}, ${itemsOf(d)}`} right={<Tag status={d.status} />} onPress={() => router.push(`/stop/${d.id}`)} />)}</Rows>}
    </Screen>
  );
}
