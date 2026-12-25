/** Pictures for the shop need no more than this. It also covers screens with two pixels per point. */
const LONGEST_SIDE = 1600;

/**
 * Makes a photo for a public page small before it is uploaded. Drawing it again also removes hidden data such as the place where it was taken.
 * Documents are never changed: a reviewer must see exactly what was handed in.
 */
export async function smallImage(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error('This picture cannot be opened. Choose another one.'); });
  try {
    const scale = Math.min(1, LONGEST_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(image.width * scale)); canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    // A browser that cannot write WebP answers with a PNG, which the API accepts as well.
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/webp', 0.82));
    if (!blob) throw new Error('This picture cannot be prepared. Choose another one.');
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + (blob.type === 'image/webp' ? '.webp' : '.png'), { type: blob.type });
  } finally { image.close(); }
}
