import type { NativeFile } from '@aquaflow/api-client';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

/** Browser preview: the picture itself is kept as a data address inside the waiting action. */
export async function keepPicture(uri: string): Promise<{ uri: string; name: string; type: string }> {
  const image = await ImageManipulator.manipulate(uri).resize({ width: 1600 }).renderAsync();
  const small = await image.saveAsync({ compress: 0.7, format: SaveFormat.JPEG, base64: true });
  return { uri: small.base64 ? `data:image/jpeg;base64,${small.base64.replace(/^data:[^,]*,/, '')}` : small.uri, name: `${Date.now().toString(36)}.jpg`, type: 'image/jpeg' };
}
export const previewOf = (uri: string): string => uri;
export async function openPicture(p: { uri: string; name: string; type: string }): Promise<Blob | NativeFile> { return (await fetch(p.uri)).blob(); }
export function dropPicture(_uri: string): void { /* nothing outside the action */ }
export function cleanPictures(_keep: Set<string>): void { /* nothing outside the actions */ }
