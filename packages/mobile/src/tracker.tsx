import { useSession } from '@aquaflow/auth';
import * as Location from 'expo-location';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

export interface Place { latitude: number; longitude: number }
/** Asks once, at the moment it is useful. Work goes on when the person says no. */
export async function askForLocation(): Promise<boolean> { try { return (await Location.requestForegroundPermissionsAsync()).granted; } catch { return false; } }
export async function whereAmI(): Promise<Place | undefined> {
  if (!(await askForLocation())) return undefined;
  try { const p = await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), new Promise<null>((r) => setTimeout(() => r(null), 6_000))]); return p ? { latitude: p.coords.latitude, longitude: p.coords.longitude } : undefined; } catch { return undefined; }
}

/**
 * Shares the rider's position with the customers who are being served right now, only while this app is open on the screen.
 * Positions are not stored on the phone: a place from an hour ago helps nobody.
 */
export function Tracker({ deliveries }: { deliveries: string[] }) {
  const { client, status } = useSession(); const points = useRef<(Place & { recordedAt: string })[]>([]); const ids = deliveries.join(','); const last = useRef(ids); last.current = ids;
  useEffect(() => {
    if (!ids || status !== 'ready') return; let watch: Location.LocationSubscription | undefined; let over = false;
    void (async () => {
      const allowed = await Location.getForegroundPermissionsAsync().catch(() => null); if (!allowed?.granted || over) return;
      watch = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, timeInterval: 20_000, distanceInterval: 40 }, (p) => { if (AppState.currentState === 'active') points.current = [...points.current, { latitude: p.coords.latitude, longitude: p.coords.longitude, recordedAt: new Date(p.timestamp).toISOString() }].slice(-100); });
      if (over) watch.remove();
    })().catch(() => undefined);
    const timer = setInterval(() => { const batch = points.current; if (!batch.length) return; points.current = []; for (const id of last.current.split(',')) client.post(`/deliveries/${id}/tracking`, { points: batch }).catch(() => undefined); }, 20_000);
    return () => { over = true; watch?.remove(); clearInterval(timer); };
  }, [ids, status, client]);
  return null;
}
