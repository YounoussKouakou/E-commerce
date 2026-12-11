const ZERO_DECIMAL_CURRENCIES = new Set(['XOF', 'XAF']);

export function formatPrice(amountMinor, currency = 'XOF') {
  const value = Number(amountMinor) || 0;
  const code = (currency || 'XOF').toUpperCase();

  if (ZERO_DECIMAL_CURRENCIES.has(code)) {
    const formatted = Math.round(value)
      .toString()
      .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return `${formatted} FCFA`;
  }

  try {
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: code,
    }).format(value / 100);
  } catch {
    return `${(value / 100).toFixed(2)} ${code}`;
  }
}

export function normalizeText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
