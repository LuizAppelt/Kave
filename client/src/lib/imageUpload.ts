import { SERVER_URL } from './social';
import { getStoredSessionToken } from './auth';

const MAX_DIMENSION = 1280;
const MAX_RAW_INPUT_BYTES = 12 * 1024 * 1024; // 12 MB raw before resize
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB after compression
const MAX_RAW_GIF_BYTES = 2.5 * 1024 * 1024; // 2.5 MB for animated GIFs

const ALLOWED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function buildUploadAuthHeaders(): Record<string, string> {
  const token = getStoredSessionToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function compressToBlob(file: File): Promise<{ blob: Blob; contentType: string }> {
  if (!ALLOWED_MIMES.has(file.type)) {
    throw new Error('Formato não suportado. Use PNG, JPEG, WebP ou GIF (SVG não é permitido).');
  }

  if (file.type === 'image/gif') {
    if (file.size > MAX_RAW_GIF_BYTES) {
      throw new Error('GIF muito grande (máximo 2,5 MB).');
    }
    return { blob: file, contentType: 'image/gif' };
  }

  if (file.size > MAX_RAW_INPUT_BYTES) {
    throw new Error('Imagem original muito grande (máximo 12 MB).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível decodificar a imagem.'));
      el.src = objectUrl;
    });

    let { width, height } = img;
    if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
      const ratio = Math.min(MAX_DIMENSION / width, MAX_DIMENSION / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      if (file.size > MAX_UPLOAD_BYTES) {
        throw new Error('Imagem muito grande (máximo 5 MB).');
      }
      return { blob: file, contentType: file.type };
    }

    ctx.drawImage(img, 0, 0, width, height);
    const outMime = file.type === 'image/png' ? 'image/webp' : 'image/jpeg';

    const compressed = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), outMime, 0.84)
    );

    const chosenBlob = compressed && compressed.size < file.size ? compressed : file;
    const chosenMime = compressed && compressed.size < file.size ? outMime : file.type;

    if (chosenBlob.size > MAX_UPLOAD_BYTES) {
      throw new Error('Imagem excede o limite de 5 MB mesmo após compressão.');
    }

    return { blob: chosenBlob, contentType: chosenMime };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Compresses an image client-side and uploads it via authenticated HTTP to
 * Cloudflare R2 / S3 (presigned URL) or the server's HTTP upload endpoint.
 * Never returns base64 data URLs, keeping WebSocket frames, RAM, and localStorage clean.
 */
export async function readAndCompressImage(file: File): Promise<string> {
  const { blob, contentType } = await compressToBlob(file);
  const authHeaders = buildUploadAuthHeaders();

  // Step 1: Ask server for presigned R2/S3 upload URL (or direct HTTP upload mode)
  const presignRes = await fetch(`${SERVER_URL}/api/uploads/presign`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      contentType,
      contentLength: blob.size,
    }),
  });

  if (presignRes.status === 401) {
    throw new Error('Faça login para enviar imagens.');
  }

  const presignData = await presignRes.json().catch(() => ({}));
  if (!presignRes.ok) {
    throw new Error(presignData?.error || 'Falha ao iniciar upload de imagem.');
  }

  // Step 2a: Direct-to-R2 presigned PUT
  if (presignData.mode === 'presigned' && presignData.uploadUrl && presignData.imageUrl) {
    const putRes = await fetch(presignData.uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
      },
      body: blob,
    });
    if (!putRes.ok) {
      throw new Error('Falha ao enviar imagem para o armazenamento.');
    }
    return String(presignData.imageUrl);
  }

  // Step 2b: Direct authenticated HTTP binary upload to Kave server
  const uploadRes = await fetch(`${SERVER_URL}/api/uploads/image`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': contentType,
      ...authHeaders,
    },
    body: blob,
  });

  const uploadData = await uploadRes.json().catch(() => ({}));
  if (!uploadRes.ok || !uploadData?.url) {
    throw new Error(uploadData?.error || 'Falha ao enviar imagem.');
  }

  return String(uploadData.url);
}
