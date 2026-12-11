import React from 'react';
import { MessageCircle, Phone } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { DISPLAY_PHONE, TEL_HREF, WHATSAPP_BASE_URL } from '../utils/whatsapp';

export default function Footer() {
  const { setView, setCartOpen } = useStore();

  return (
    <footer className="bg-stone-900 text-stone-400 py-10 mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <img
            src="/images/logo-mara.jpg"
            alt="Logo MARA"
            className="w-9 h-9 rounded-lg object-cover ring-1 ring-stone-700"
          />
          <div>
            <p className="text-white font-semibold text-sm">MARA</p>
            <p className="text-xs text-stone-400">Montres connectées, audio & accessoires</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <button
            type="button"
            onClick={() => setView('shop')}
            className="hover:text-white transition"
          >
            Catalogue
          </button>
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="hover:text-white transition"
          >
            Mon Panier
          </button>
          <span className="text-stone-600">|</span>
          <a
            href={TEL_HREF}
            className="inline-flex items-center gap-1.5 text-amber-300 hover:text-amber-200 font-semibold transition"
          >
            <Phone className="w-3.5 h-3.5" />
            <span>{DISPLAY_PHONE}</span>
          </a>
          <a
            href={WHATSAPP_BASE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30 font-medium transition"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>WhatsApp</span>
          </a>
          <span className="text-stone-600">|</span>
          <span>© 2026 MARA</span>
        </div>
      </div>
    </footer>
  );
}
