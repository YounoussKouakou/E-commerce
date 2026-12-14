import React, { useEffect, useState } from 'react';
import { ShoppingBag, Store, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { formatPrice } from '../utils/format';

export default function ProductModal() {
  const { activeProduct, setActiveProductId, addToCart, setCartOpen } = useStore();
  const [selectedOption, setSelectedOption] = useState('Standard');
  const [qty, setQty] = useState(1);

  useEffect(() => {
    if (activeProduct) {
      setSelectedOption(activeProduct.options?.[0] || 'Standard');
      setQty(1);
    }
  }, [activeProduct]);

  if (!activeProduct) return null;

  const options = activeProduct.options?.length ? activeProduct.options : ['Standard'];
  const outOfStock = activeProduct.stock <= 0;

  return (
    <div
      onClick={(e) => e.target === e.currentTarget && setActiveProductId(null)}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/60 backdrop-blur-sm"
    >
      <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl relative grid grid-cols-1 md:grid-cols-2">
        <button
          type="button"
          onClick={() => setActiveProductId(null)}
          className="absolute top-4 right-4 z-10 w-9 h-9 rounded-full bg-white/90 hover:bg-stone-100 text-stone-700 flex items-center justify-center shadow-sm transition"
          aria-label="Fermer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="bg-stone-100 flex flex-col">
          <div className="aspect-[4/3] md:flex-1 overflow-hidden">
            <img
              src={activeProduct.image}
              alt={activeProduct.name}
              onError={(e) => {
                e.currentTarget.onerror = null;
                e.currentTarget.src = '/images/logo-mara.jpg';
              }}
              className="w-full h-full object-cover"
            />
          </div>
        </div>

        <div className="p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 mb-2">
              <span className="font-semibold text-amber-700 uppercase tracking-wider">
                {activeProduct.category}
              </span>
              <span>•</span>
              <span className="font-mono text-stone-500">{activeProduct.sku}</span>
              {activeProduct.shop?.name && (
                <>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1 text-stone-700 font-medium">
                    <Store className="w-3.5 h-3.5" />
                    {activeProduct.shop.name}
                  </span>
                </>
              )}
            </div>

            <h2 className="text-2xl font-bold text-stone-900 mb-2">{activeProduct.name}</h2>
            <div className="flex items-baseline gap-2.5 mb-4">
              <span className="text-2xl font-bold text-stone-900">
                {formatPrice(activeProduct.price, activeProduct.currency)}
              </span>
            </div>

            {activeProduct.descriptionHtml ? (
              <div
                className="text-sm text-stone-600 leading-relaxed mb-5 space-y-2 [&_ul]:list-disc [&_ul]:pl-5"
                // Server-sanitized via strict rehype-sanitize pipeline
                dangerouslySetInnerHTML={{ __html: activeProduct.descriptionHtml }}
              />
            ) : (
              <p className="text-sm text-stone-600 leading-relaxed mb-5">
                {activeProduct.description}
              </p>
            )}

            <div className="mb-5">
              <span className="block text-xs font-semibold text-stone-700 mb-2">Variante</span>
              <div className="flex flex-wrap gap-2">
                {options.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setSelectedOption(opt)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition ${
                      opt === selectedOption
                        ? 'bg-stone-900 text-white border-stone-900'
                        : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-stone-700">Quantité</span>
                <div className="inline-flex items-center border border-stone-200 rounded-xl bg-white">
                  <button
                    type="button"
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                    className="w-8 h-8 flex items-center justify-center text-stone-600 hover:bg-stone-100 rounded-l-xl"
                  >
                    -
                  </button>
                  <span className="w-9 text-center text-sm font-semibold">{qty}</span>
                  <button
                    type="button"
                    onClick={() => setQty((q) => Math.min(activeProduct.stock, q + 1))}
                    className="w-8 h-8 flex items-center justify-center text-stone-600 hover:bg-stone-100 rounded-r-xl"
                  >
                    +
                  </button>
                </div>
              </div>
              <span
                className={`text-xs font-medium ${
                  outOfStock ? 'text-rose-600' : 'text-emerald-700'
                }`}
              >
                {outOfStock ? 'Rupture de stock' : `${activeProduct.stock} disponible(s)`}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={outOfStock}
            onClick={() => {
              addToCart(activeProduct.id, selectedOption, qty);
              setActiveProductId(null);
              setCartOpen(true);
            }}
            className={`w-full py-3.5 rounded-xl text-sm font-semibold transition flex items-center justify-center gap-2 ${
              outOfStock
                ? 'bg-stone-200 text-stone-400 cursor-not-allowed'
                : 'bg-amber-700 hover:bg-amber-800 text-white shadow-sm'
            }`}
          >
            <ShoppingBag className="w-4 h-4" />
            <span>{outOfStock ? 'Indisponible' : 'Ajouter au panier'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
