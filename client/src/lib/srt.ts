export const MAX_SUBTITLE_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface SubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

/**
 * Decodes an ArrayBuffer as UTF-8 (fatal) with automatic fallback to Windows-1252
 * so PT-BR subtitles encoded in ANSI/ISO-8859-1 preserve accents cleanly.
 */
export function decodeSubtitleBuffer(buffer: ArrayBuffer): string {
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    decoded = new TextDecoder('windows-1252').decode(buffer);
  }
  // Strip UTF-8 BOM if present
  return decoded.replace(/^\uFEFF/, '');
}

/**
 * Strips SSA/ASS override tags ({\an8}, {\i1}, etc.) and unsafe HTML tags (<font>, <script>, etc.)
 * while converting <br> to newlines and decoding basic HTML entities.
 */
export function sanitizeCueText(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function parseTimestampToSeconds(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 2) {
    const [mStr, sStr] = parts;
    const m = Number(mStr);
    const s = Number(sStr);
    if (!Number.isFinite(m) || !Number.isFinite(s)) return null;
    return m * 60 + s;
  }
  if (parts.length === 3) {
    const [hStr, mStr, sStr] = parts;
    const h = Number(hStr);
    const m = Number(mStr);
    const s = Number(sStr);
    if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(s)) return null;
    return h * 3600 + m * 60 + s;
  }
  return null;
}

function formatVttTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const hh = String(hours).padStart(2, '0');
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  const mmm = String(Math.min(999, ms)).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${mmm}`;
}

const TIMING_LINE_RE =
  /^\s*((?:\d{1,2}:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)/;

/**
 * Parses .srt or .vtt text cue-by-cue with flexible timestamps and sanitized dialogue text.
 */
export function parseSubtitleText(content: string): SubtitleCue[] {
  const normalized = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) continue;

    // Skip WEBVTT header / NOTE / STYLE / REGION blocks
    const firstUpper = lines[0].trim().toUpperCase();
    if (
      firstUpper.startsWith('WEBVTT') ||
      firstUpper.startsWith('NOTE') ||
      firstUpper.startsWith('STYLE') ||
      firstUpper.startsWith('REGION')
    ) {
      continue;
    }

    let timingIdx = 0;
    let match = TIMING_LINE_RE.exec(lines[0]);
    if (!match && lines.length >= 2) {
      timingIdx = 1;
      match = TIMING_LINE_RE.exec(lines[1]);
    }
    if (!match) continue;

    const startSec = parseTimestampToSeconds(match[1]);
    const endSec = parseTimestampToSeconds(match[2]);
    if (startSec === null || endSec === null || endSec <= startSec) continue;

    const rawText = lines.slice(timingIdx + 1).join('\n');
    const cleanText = sanitizeCueText(rawText);
    if (!cleanText) continue;

    cues.push({ startSec, endSec, text: cleanText });
  }

  return cues;
}

export function cuesToVttBlobUrl(cues: SubtitleCue[]): string {
  const body = cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatVttTimestamp(cue.startSec)} --> ${formatVttTimestamp(cue.endSec)}\n${cue.text}`
    )
    .join('\n\n');
  const vtt = `WEBVTT\n\n${body}\n`;
  const blob = new Blob([vtt], { type: 'text/vtt;charset=utf-8' });
  return URL.createObjectURL(blob);
}

/**
 * Converts an .srt or .vtt subtitle string to a sanitized WebVTT Blob URL.
 */
export function srtToVttBlobUrl(content: string, _isAlreadyVtt = false): string {
  const cues = parseSubtitleText(content);
  return cuesToVttBlobUrl(cues);
}

/**
 * Reads an uploaded .srt/.vtt File safely (5 MB cap, UTF-8 with Windows-1252 fallback).
 */
export async function parseSubtitleFile(file: File): Promise<{
  vttUrl: string;
  cues: SubtitleCue[];
}> {
  if (file.size > MAX_SUBTITLE_FILE_BYTES) {
    throw new Error('Arquivo de legenda excede o limite de 5 MB.');
  }
  const buffer = await file.arrayBuffer();
  const decoded = decodeSubtitleBuffer(buffer);
  const cues = parseSubtitleText(decoded);
  if (cues.length === 0) {
    throw new Error('Nenhuma legenda válida encontrada no arquivo.');
  }
  const vttUrl = cuesToVttBlobUrl(cues);
  return { vttUrl, cues };
}
