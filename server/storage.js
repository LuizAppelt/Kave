import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export let LOCAL_UPLOADS_DIR = path.join(__dirname, 'uploads');

export const ALLOWED_IMAGE_MIMES = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_GIF_BYTES = 2.5 * 1024 * 1024; // 2.5 MB

let s3Client = null;
let r2Config = null;

export function initStorage() {
  const endpoint = (process.env.R2_ENDPOINT || '').trim();
  const bucket = (process.env.R2_BUCKET || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const region = (process.env.R2_REGION || 'auto').trim();
  const publicUrl = (process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '');

  if (endpoint && bucket && accessKeyId && secretAccessKey) {
    s3Client = new S3Client({
      region,
      endpoint,
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle: true,
    });
    r2Config = { endpoint, bucket, region, publicUrl };
    console.log(`[kave-storage] Cloudflare R2 / S3 storage enabled (bucket: ${bucket}).`);
    return { mode: 'r2' };
  }

  try {
    fs.mkdirSync(LOCAL_UPLOADS_DIR, { recursive: true });
  } catch {
    LOCAL_UPLOADS_DIR = path.join(os.tmpdir(), 'kave-uploads');
    fs.mkdirSync(LOCAL_UPLOADS_DIR, { recursive: true });
  }
  console.log(`[kave-storage] R2 não configurado — usando armazenamento HTTP local em ${LOCAL_UPLOADS_DIR}.`);
  return { mode: 'local' };
}

export function getStorageMode() {
  return s3Client ? 'r2' : 'local';
}

/**
 * Verifies real binary magic bytes so SVG/HTML cannot be smuggled under image/png.
 */
export function detectImageMimeFromBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF: GIF87a or GIF89a
  const header6 = buf.subarray(0, 6).toString('ascii');
  if (header6 === 'GIF87a' || header6 === 'GIF89a') {
    return 'image/gif';
  }

  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Generates a presigned PUT URL for direct client-to-R2 upload (when R2 is configured).
 */
export async function createPresignedImageUpload({ userId, contentType, contentLength }) {
  if (!s3Client || !r2Config) {
    return null;
  }
  const ext = ALLOWED_IMAGE_MIMES.get(contentType);
  if (!ext) {
    throw new Error('Tipo de imagem não suportado (use PNG, JPEG, WebP ou GIF).');
  }
  const maxAllowed = contentType === 'image/gif' ? MAX_GIF_BYTES : MAX_IMAGE_BYTES;
  if (!Number.isFinite(contentLength) || contentLength <= 0 || contentLength > maxAllowed) {
    throw new Error(`Imagem excede o limite de ${(maxAllowed / (1024 * 1024)).toFixed(1)} MB.`);
  }

  const safeUser = String(userId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36);
  const key = `uploads/${safeUser}/${Date.now()}-${crypto.randomUUID()}.${ext}`;

  const putCmd = new PutObjectCommand({
    Bucket: r2Config.bucket,
    Key: key,
    ContentType: contentType,
    ContentLength: contentLength,
    CacheControl: 'public, max-age=31536000, immutable',
  });

  const uploadUrl = await getSignedUrl(s3Client, putCmd, { expiresIn: 120 });

  let imageUrl;
  if (r2Config.publicUrl) {
    imageUrl = `${r2Config.publicUrl}/${key}`;
  } else {
    const getCmd = new GetObjectCommand({ Bucket: r2Config.bucket, Key: key });
    // Signed GET URL valid for 7 days (S3 v4 max)
    imageUrl = await getSignedUrl(s3Client, getCmd, { expiresIn: 60 * 60 * 24 * 7 });
  }

  return { uploadUrl, key, imageUrl, contentType };
}

/**
 * Stores a validated image buffer in Cloudflare R2 (if configured) or local disk (dev fallback).
 */
export async function storeImageBuffer({ buffer, userId, baseUrl }) {
  const detectedMime = detectImageMimeFromBuffer(buffer);
  if (!detectedMime || !ALLOWED_IMAGE_MIMES.has(detectedMime)) {
    throw new Error('Arquivo inválido ou formato não permitido (somente PNG, JPEG, WebP ou GIF).');
  }

  const maxAllowed = detectedMime === 'image/gif' ? MAX_GIF_BYTES : MAX_IMAGE_BYTES;
  if (buffer.length > maxAllowed) {
    throw new Error(`Imagem muito grande (máximo ${(maxAllowed / (1024 * 1024)).toFixed(1)} MB).`);
  }

  const ext = ALLOWED_IMAGE_MIMES.get(detectedMime);
  const filename = `${Date.now()}-${crypto.randomUUID()}.${ext}`;

  if (s3Client && r2Config) {
    const safeUser = String(userId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36);
    const key = `uploads/${safeUser}/${filename}`;
    await s3Client.send(
      new PutObjectCommand({
        Bucket: r2Config.bucket,
        Key: key,
        Body: buffer,
        ContentType: detectedMime,
        CacheControl: 'public, max-age=31536000, immutable',
      })
    );

    if (r2Config.publicUrl) {
      return { url: `${r2Config.publicUrl}/${key}`, mime: detectedMime, bytes: buffer.length };
    }
    const signedGet = await getSignedUrl(
      s3Client,
      new GetObjectCommand({ Bucket: r2Config.bucket, Key: key }),
      { expiresIn: 60 * 60 * 24 * 7 }
    );
    return { url: signedGet, mime: detectedMime, bytes: buffer.length };
  }

  // Local HTTP storage fallback (still keeps base64 out of WebSocket/RAM/localStorage)
  fs.mkdirSync(LOCAL_UPLOADS_DIR, { recursive: true });
  const filePath = path.join(LOCAL_UPLOADS_DIR, filename);
  fs.writeFileSync(filePath, buffer);
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const url = cleanBase ? `${cleanBase}/api/uploads/${filename}` : `/api/uploads/${filename}`;
  return { url, mime: detectedMime, bytes: buffer.length };
}
