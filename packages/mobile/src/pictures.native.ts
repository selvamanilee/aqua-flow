import type { NativeFile } from '@aquaflow/api-client';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

/** Pictures wait in the app's private folder until the server has them. Only the name is stored: iOS moves the folder with every update. */
const folder = (): Directory => { const d = new Directory(Paths.document, 'outbox'); if (!d.exists) d.create({ intermediates: true, idempotent: true }); return d; };
const at = (name: string): File => new File(folder(), name);

export async function keepPicture(uri: string): Promise<{ uri: string; name: string; type: string }> {
  const image = await ImageManipulator.manipulate(uri).resize({ width: 1600 }).renderAsync();
  const small = await image.saveAsync({ compress: 0.7, format: SaveFormat.JPEG }); const name = `${randomUUID()}.jpg`;
  await new File(small.uri).move(at(name)); return { uri: name, name, type: 'image/jpeg' };
}
export const previewOf = (uri: string): string => at(uri).uri;
export async function openPicture(p: { uri: string; name: string; type: string }): Promise<Blob | NativeFile> { const f = at(p.uri); if (!f.exists) throw new Error('missing'); return f as unknown as NativeFile; }
export function dropPicture(uri: string): void { try { const f = at(uri); if (f.exists) f.delete(); } catch { /* removed by the next cleanup */ } }
/** Removes pictures that no waiting action refers to. */
export function cleanPictures(keep: Set<string>): void { try { for (const f of folder().list()) if (f instanceof File && !keep.has(f.name)) f.delete(); } catch { /* next time */ } }
