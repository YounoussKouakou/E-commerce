import { formatPrice } from './format';

export const WHATSAPP_NUMBER = import.meta.env.VITE_WHATSAPP_NUMBER || '2250709239345';
export const DISPLAY_PHONE = import.meta.env.VITE_DISPLAY_PHONE || '+225 07 09 23 93 45';
export const TEL_HREF = `tel:+${WHATSAPP_NUMBER.replace(/[^\d]/g, '')}`;
export const WHATSAPP_BASE_URL = `https://wa.me/${WHATSAPP_NUMBER.replace(/[^\d]/g, '')}`;

export function buildWhatsAppOrderUrl({
  orderId,
  customerName,
  phone,
  address,
  city,
  paymentMethod,
  currency = 'XOF',
  items,
  subtotal,
  shipping,
  total,
}) {
  const lines = [
    '🛍️ *NOUVELLE COMMANDE MARA*',
    `Référence : *${orderId}*`,
    '',
    `👤 *Client* : ${customerName}`,
    `📞 *Téléphone* : ${phone}`,
    `📍 *Livraison* : ${address}, ${city}`,
    `💳 *Paiement* : ${paymentMethod}`,
    '',
    '📦 *Articles commandés* :',
    ...items.map(
      (it) =>
        `• ${it.qty}× ${it.name}${it.option ? ` (${it.option})` : ''} — ${formatPrice(
          it.price * it.qty,
          currency
        )}`
    ),
    '',
    `Sous-total : ${formatPrice(subtotal, currency)}`,
    `Livraison : ${shipping === 0 ? 'Offerte' : formatPrice(shipping, currency)}`,
    `💰 *TOTAL À RÉGLER : ${formatPrice(total, currency)}*`,
  ];

  return `${WHATSAPP_BASE_URL}?text=${encodeURIComponent(lines.join('\n'))}`;
}
