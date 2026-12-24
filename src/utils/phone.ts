export function normalizePhoneNumber(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) {
    return '';
  }
  if (hasPlus) {
    return `+${digits}`;
  }
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  return `+${digits}`;
}

export function maskPhoneNumber(phone: string): string {
  const normalized = normalizePhoneNumber(phone);
  if (normalized.length <= 4) {
    return '****';
  }
  const visibleEnd = normalized.slice(-4);
  const prefix = normalized.startsWith('+') ? normalized.slice(0, 3) : '';
  return `${prefix}******${visibleEnd}`;
}
