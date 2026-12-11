import React from 'react';
import { useStore } from '../context/StoreContext';
import { DISPLAY_PHONE, TEL_HREF } from '../utils/whatsapp';

export default function TopBar() {
  const { shops, products } = useStore();

  return (
    <div className="bg-stone-900 text-stone-100 text-xs sm:text-sm py-2 px-4 text-center">
      <span className="font-medium">
        Mara Boutique — Stock temps réel piloté par{' '}
        <code className="font-mono text-amber-300">README.md</code>
      </span>
      <span className="mx-2 text-stone-500">•</span>
      <span className="text-stone-300">
        {shops.length} boutique{shops.length > 1 ? 's' : ''} • {products.length} article
        {products.length > 1 ? 's' : ''}
      </span>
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
