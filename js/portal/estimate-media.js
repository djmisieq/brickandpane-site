// The same paper dimensions are used by the browser's print view, PDF and Word.
export const MEDIA_KINDS = ['drawing', 'photo'];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PAPER_WIDTH = 170;
const MAX_PAPER_HEIGHT = 135;

export const maxPaperWidth = (image) => Math.floor(Math.min(MAX_PAPER_WIDTH, MAX_PAPER_HEIGHT * image.width / image.height) * 10) / 10;
export function mediaSize(image, drawingMm = 0) {
  const ratio = image.width / image.height;
  const width = Math.min(Number(drawingMm) || 110, maxPaperWidth(image));
  return { width, height: width / ratio };
}

export async function inspectImage(file) {
  if (file.size === 0 || file.size > MAX_IMAGE_BYTES) throw new Error('size');
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n);
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!png && !jpeg) throw new Error('format');
  const type = png ? 'image/png' : 'image/jpeg';
  const image = new Image();
  const url = URL.createObjectURL(new Blob([file], { type }));
  try {
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height || width * height > 24000000 || maxPaperWidth({ width, height }) < 1) throw new Error('size');
    return { type, width, height };
  } finally { URL.revokeObjectURL(url); }
}

export function estimateMedia(path, store) {
  return store.estimateMediaBlob(path).then((blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([blob], { type: path.endsWith('.png') ? 'image/png' : 'image/jpeg' }));
  }));
}
