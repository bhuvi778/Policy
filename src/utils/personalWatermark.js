import { getAdvisorDisplayName } from './profileIdentity';

export const watermarkNumber = (value, fallback, low, high) => {
  const number = value === '' || value == null ? NaN : Number(value);
  return Number.isFinite(number) ? Math.max(low, Math.min(high, number)) : fallback;
};
export const normalizePersonalWatermark = (value = {}) => ({
  enabled: value.enabled !== false,
  text: String(value.text || '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 120),
  x: watermarkNumber(value.x, 0.5, 0.05, 0.95),
  // Reserve the bottom band for insurance disclaimers in the original artwork.
  y: watermarkNumber(value.y, 0.5, 0.08, 0.8),
  size: watermarkNumber(value.size, 0.055, 0.025, 0.1),
  opacity: watermarkNumber(value.opacity, 0.18, 0.05, 0.6),
  color: /^#[a-f0-9]{6}$/i.test(value.color || '') ? value.color : '#111111',
  mode: value.mode === 'ticker' ? 'ticker' : 'static',
  orientation: value.orientation === 'horizontal' ? 'horizontal' : 'diagonal',
});
export const defaultPersonalWatermark = user => normalizePersonalWatermark({
  text: [getAdvisorDisplayName(user || {}), user?.mobile || user?.phone].filter(Boolean).join(' • '),
});
export const personalWatermarkPayload = settings => {
  const value = normalizePersonalWatermark(settings);
  return { includeWatermark: value.enabled, watermarkText: value.text,
    watermarkX: value.x, watermarkY: value.y, watermarkSize: value.size,
    watermarkOpacity: value.opacity, watermarkColor: value.color,
    watermarkMode: value.mode, watermarkOrientation: value.orientation };
};
