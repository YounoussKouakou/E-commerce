import React from 'react';
import { ArrowDown, MessageCircle, RefreshCw, ShieldCheck, Sparkles, Truck } from 'lucide-react';
import { WHATSAPP_BASE_URL } from '../utils/whatsapp';

export default function Hero() {
  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-8">
      <div className="relative rounded-3xl overflow-hidden shadow-lg bg-stone-900 min-h-[340px] sm:min-h-[420px] flex items-end sm:items-center">
        <img
          src="/images/hero-tech.jpg"
          alt="Collection Tech MARA"
          className="absolute inset-0 w-full h-full object-cover object-center opacity-85"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-stone-950/90 via-stone-950/50 to-stone-950/20 sm:bg-gradient-to-r sm:from-stone-950/85 sm:via-stone-950/45 sm:to-transparent" />

        <div className="relative z-10 p-6 sm:p-10 lg:p-14 max-w-xl text-white">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-semibold tracking-wide uppercase mb-4">
            <Sparkles className="w-3.5 h-3.5" /> Nouvelle Collection 2026
          </span>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight leading-tight mb-4">
            Des pièces choisies avec soin pour votre quotidien.
          </h1>
          <p className="text-stone-200 text-sm sm:text-base mb-6 leading-relaxed">
            Montres connectées, audio sans fil et accessoires sélectionnés pour allier style,
            qualité et prix accessibles au quotidien.
          </p>
          <div className="flex flex-wrap gap-3">
            <a
              href="#catalogue"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-amber-600 hover:bg-amber-500 text-white text-sm font-semibold transition shadow-md"
            >
              <span>Explorer le catalogue</span>
              <ArrowDown className="w-4 h-4" />
            </a>
            <a
              href={WHATSAPP_BASE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-sm text-white border border-white/25 text-sm font-semibold transition"
            >
              <MessageCircle className="w-4 h-4" />
              <span>Nous contacter</span>
            </a>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-6">
        <div className="bg-white rounded-2xl p-4 border border-stone-200/80 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
            <Truck className="w-5 h-5" />
          </div>
          <div>
            <p className="font-semibold text-sm text-stone-900">Livraison express 24-48h</p>
            <p className="text-xs text-stone-500">
              1 500 FCFA • 2 000 FCFA (Bingerville, Port-Bouët, Anyama) • Gratuite dès 50 000 FCFA
            </p>
          </div>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-stone-200/80 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="font-semibold text-sm text-stone-900">Paiement à la livraison</p>
            <p className="text-xs text-stone-500">Réglez sereinement à la réception de votre colis</p>
          </div>
        </div>
        <div className="bg-white rounded-2xl p-4 border border-stone-200/80 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-stone-100 text-stone-700 flex items-center justify-center shrink-0">
            <RefreshCw className="w-5 h-5" />
          </div>
          <div>
            <p className="font-semibold text-sm text-stone-900">Échanges & retours faciles</p>
            <p className="text-xs text-stone-500">Satisfait ou remboursé sous 14 jours</p>
          </div>
        </div>
      </div>
    </section>
  );
}
