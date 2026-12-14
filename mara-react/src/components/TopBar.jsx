import React from 'react';
import { DISPLAY_PHONE, TEL_HREF } from '../utils/whatsapp';

export default function TopBar() {
  return (
    <div className="bg-stone-900 text-stone-100 text-xs sm:text-sm py-2 px-4 text-center">
      <span className="font-medium">Livraison offerte dès 50 000 FCFA</span>
      <span className="mx-2 text-stone-500">•</span>
      <span className="text-amber-300 font-medium">Paiement à la livraison</span>
      <span className="hidden sm:inline mx-2 text-stone-500">•</span>
      <a
        href={TEL_HREF}
        className="hidden sm:inline-flex items-center gap-1 text-stone-200 hover:text-amber-300 transition font-medium"
      >
        Contact : {DISPLAY_PHONE}
      </a>
    </div>
  );
}
