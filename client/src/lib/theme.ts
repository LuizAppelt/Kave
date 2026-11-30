import { DEFAULT_CUSTOM_THEME, type CustomThemeColors, type ThemeId } from '../types';

const CUSTOM_CSS_KEYS = [
  '--kave-bg',
  '--kave-sidebar',
  '--kave-userbar',
  '--kave-surface',
  '--kave-border',
  '--kave-primary',
  '--kave-primary-hover',
  '--kave-primary-fg',
  '--kave-primary-soft',
  '--kave-primary-border',
  '--kave-primary-glow',
  '--kave-secondary',
  '--kave-secondary-soft',
  '--kave-secondary-border',
  '--kave-tertiary',
  '--kave-tertiary-soft',
  '--kave-tertiary-border',
  '--kave-online',
  '--kave-meter-gradient',
] as const;

export function normalizeHex(input: string, fallback: string): string {
  const clean = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const expanded = clean
      .split('')
      .map((c) => c + c)
      .join('');
    return `#${expanded.toUpperCase()}`;
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const norm = normalizeHex(hex, '#FF0055').slice(1);
  return [
    parseInt(norm.slice(0, 2), 16),
    parseInt(norm.slice(2, 4), 16),
    parseInt(norm.slice(4, 6), 16),
  ];
}

function mixHex(baseHex: string, accentHex: string, weight: number): string {
  const [br, bg, bb] = hexToRgb(baseHex);
  const [ar, ag, ab] = hexToRgb(accentHex);
  const mix = (b: number, a: number) => Math.round(b + (a - b) * weight);
  return `#${[mix(br, ar), mix(bg, ag), mix(bb, ab)]
    .map((v) => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

function lightenHex(hex: string, amount = 0.14): string {
  const [r, g, b] = hexToRgb(hex);
  const mix = (c: number) => Math.min(255, Math.round(c + (255 - c) * amount));
  return `#${[mix(r), mix(g), mix(b)]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

function getContrastText(hex: string): '#000000' | '#FFFFFF' {
  const [r, g, b] = hexToRgb(hex);
  // Relative perceptual luminance (sRGB approximation)
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 152 ? '#000000' : '#FFFFFF';
}

export function applyThemeToDocument(theme: ThemeId, custom: CustomThemeColors): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme === 'custom' ? 'cyber-nocturne' : theme);

  if (theme !== 'custom') {
    for (const key of CUSTOM_CSS_KEYS) {
      root.style.removeProperty(key);
    }
    return;
  }

  const primary = normalizeHex(custom.primary, DEFAULT_CUSTOM_THEME.primary);
  const secondary = normalizeHex(custom.secondary, DEFAULT_CUSTOM_THEME.secondary);
  const tertiary = normalizeHex(custom.tertiary, DEFAULT_CUSTOM_THEME.tertiary);

  root.style.setProperty('--kave-userbar', '#040406');
  root.style.setProperty('--kave-sidebar', '#07080a');
  root.style.setProperty('--kave-bg', '#0b0c0f');
  root.style.setProperty('--kave-surface', '#111318');
  root.style.setProperty('--kave-border', mixHex('#111318', secondary, 0.18));

  root.style.setProperty('--kave-primary', primary);
  root.style.setProperty('--kave-primary-hover', lightenHex(primary, 0.1));
  root.style.setProperty('--kave-primary-fg', getContrastText(primary));
  root.style.setProperty('--kave-primary-soft', mixHex('#07080a', primary, 0.18));
  root.style.setProperty('--kave-primary-border', mixHex('#111318', primary, 0.35));
  root.style.setProperty('--kave-primary-glow', 'none');

  root.style.setProperty('--kave-secondary', secondary);
  root.style.setProperty('--kave-secondary-soft', mixHex('#07080a', secondary, 0.16));
  root.style.setProperty('--kave-secondary-border', mixHex('#111318', secondary, 0.35));

  root.style.setProperty('--kave-tertiary', tertiary);
  root.style.setProperty('--kave-tertiary-soft', mixHex('#07080a', tertiary, 0.16));
  root.style.setProperty('--kave-tertiary-border', mixHex('#111318', tertiary, 0.35));

  root.style.setProperty('--kave-online', '#10b981');
  root.style.setProperty('--kave-meter-gradient', primary);
}

export function encodeThemeCode(custom: CustomThemeColors): string {
  const p = normalizeHex(custom.primary, DEFAULT_CUSTOM_THEME.primary);
  const s = normalizeHex(custom.secondary, DEFAULT_CUSTOM_THEME.secondary);
  const t = normalizeHex(custom.tertiary, DEFAULT_CUSTOM_THEME.tertiary);
  return `KAVE:${p}:${s}:${t}`;
}

export function decodeThemeCode(code: string): CustomThemeColors | null {
  const trimmed = code.trim().toUpperCase();
  const match = trimmed.match(
    /^(?:KAVE:)?#?([0-9A-F]{6})[:,\s-]+#?([0-9A-F]{6})[:,\s-]+#?([0-9A-F]{6})$/
  );
  if (!match) return null;
  return {
    primary: `#${match[1]}`,
    secondary: `#${match[2]}`,
    tertiary: `#${match[3]}`,
  };
}
