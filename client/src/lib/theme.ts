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

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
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

  root.style.setProperty('--kave-bg', '#000000');
  root.style.setProperty('--kave-sidebar', '#05060b');
  root.style.setProperty('--kave-userbar', '#030408');
  root.style.setProperty('--kave-surface', '#09090d');
  root.style.setProperty('--kave-border', rgba(secondary, 0.16));

  root.style.setProperty('--kave-primary', primary);
  root.style.setProperty('--kave-primary-hover', lightenHex(primary, 0.14));
  root.style.setProperty('--kave-primary-fg', getContrastText(primary));
  root.style.setProperty('--kave-primary-soft', rgba(primary, 0.14));
  root.style.setProperty('--kave-primary-border', rgba(primary, 0.42));
  root.style.setProperty('--kave-primary-glow', `0 0 22px ${rgba(primary, 0.34)}`);

  root.style.setProperty('--kave-secondary', secondary);
  root.style.setProperty('--kave-secondary-soft', rgba(secondary, 0.14));
  root.style.setProperty('--kave-secondary-border', rgba(secondary, 0.38));

  root.style.setProperty('--kave-tertiary', tertiary);
  root.style.setProperty('--kave-tertiary-soft', rgba(tertiary, 0.16));
  root.style.setProperty('--kave-tertiary-border', rgba(tertiary, 0.42));

  root.style.setProperty('--kave-online', secondary);
  root.style.setProperty(
    '--kave-meter-gradient',
    `linear-gradient(90deg, ${primary} 0%, ${tertiary} 50%, ${secondary} 100%)`
  );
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
