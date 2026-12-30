/** Pictures the user attaches to a question. */

/** The first image in a paste or a drop, or null (plain text pastes as usual). */
export function imageFrom(data: Pick<DataTransfer, 'items'> | null): File | null {
  for (const item of Array.from(data?.items ?? [])) {
    if (item.kind === 'file' && item.type.startsWith('image/')) return item.getAsFile();
  }
  return null;
}

/** Sizes that fit inside `max` pixels, never enlarged. */
export function fitInside(w: number, h: number, max: number): [number, number] {
  const k = Math.min(1, max / Math.max(w, h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/** A JPEG data URL small enough to send (the server takes JPEG only, up to 3 MB). */
export async function shrinkImage(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    for (const [max, quality] of [[1600, 0.88], [1200, 0.8], [900, 0.7]]) {
      const [w, h] = fitInside(bitmap.width, bitmap.height, max);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const g = canvas.getContext('2d')!;
      g.fillStyle = '#fff'; // JPEG has no see-through: a transparent PNG would turn black
      g.fillRect(0, 0, w, h);
      g.drawImage(bitmap, 0, 0, w, h);
      const url = canvas.toDataURL('image/jpeg', quality);
      if (url.length < 2_900_000) return url;
    }
  } finally {
    bitmap.close();
  }
  throw new Error('picture too large');
}
