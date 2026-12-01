const MAX_DIMENSION = 1280;
const MAX_RAW_GIF_BYTES = 2_000_000;
const MAX_RAW_IMAGE_BYTES = 12_000_000;
const MAX_DATA_URL_LENGTH = 4_400_000;
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export async function readAndCompressImage(file: File): Promise<string> {
  if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
    throw new Error('Formato não suportado. Use PNG, JPEG, WebP ou GIF.');
  }

  // Keep animated GIFs intact up to 2MB
  if (file.type === 'image/gif') {
    if (file.size > MAX_RAW_GIF_BYTES) {
      throw new Error('GIF muito grande (máximo 2 MB).');
    }
    const gifUrl = await readFileAsDataUrl(file);
    if (gifUrl.length > MAX_DATA_URL_LENGTH) {
      throw new Error('GIF excede o limite de envio.');
    }
    return gifUrl;
  }

  if (file.size > MAX_RAW_IMAGE_BYTES) {
    throw new Error('Imagem muito grande (máximo 12 MB).');
  }

  const dataUrl = await readFileAsDataUrl(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
        const ratio = Math.min(MAX_DIMENSION / width, MAX_DIMENSION / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        if (dataUrl.length > MAX_DATA_URL_LENGTH) {
          reject(new Error('Imagem excede o limite de envio.'));
          return;
        }
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);

      // Preserve transparency for PNG/WebP when small, otherwise use WebP/JPEG
      const outMime = file.type === 'image/png' ? 'image/webp' : 'image/jpeg';
      const compressed = canvas.toDataURL(outMime, 0.84);
      const result = compressed.length < dataUrl.length ? compressed : dataUrl;
      if (result.length > MAX_DATA_URL_LENGTH) {
        reject(new Error('Imagem ainda muito grande após compressão.'));
        return;
      }
      resolve(result);
    };
    img.onerror = () => reject(new Error('Não foi possível processar a imagem.'));
    img.src = dataUrl;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Falha ao ler imagem.'));
      }
    };
    reader.onerror = () => reject(new Error('Falha ao ler imagem.'));
    reader.readAsDataURL(file);
  });
}
