import React from 'react';
import { AlertTriangle, ArrowRight, ShoppingBag, Trash2, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { formatPrice } from '../utils/format';

export default function CartDrawer() {
  const {
    cartOpen,
    setCartOpen,
    cart,
    products,
    cartTotals,
    updateCartQty,
    removeCartItem,
    setCheckoutOpen,
  } = useStore();

  if (!cartOpen) return null;

  const hasFreeOver = cartTotals.freeOver != null && cartTotals.freeOver > 0;
  const pct = hasFreeOver
    ? Math.min(100, Math.round((cartTotals.subtotal / cartTotals.freeOver) * 100))
    : 0;
  const remaining = hasFreeOver ? Math.max(0, cartTotals.freeOver - cartTotals.subtotal) : 0;

  return (
    <div className="fixed inset-0 z-50">
      <div
        onClick={() => setCartOpen(false)}
        className="absolute inset-0 bg-stone-950/50 backdrop-blur-sm"
      />
      <aside className="absolute top-0 right-0 h-full w-full max-w-md bg-white shadow-2xl flex flex-col">
        <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-amber-700" />
            <h2 className="text-lg font-bold text-stone-900">Votre Panier</h2>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-stone-100 text-stone-700">
              {cartTotals.itemCount}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setCartOpen(false)}
            className="w-9 h-9 rounded-full hover:bg-stone-100 flex items-center justify-center text-stone-600 transition"
            aria-label="Fermer le panier"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {hasFreeOver && (
          <div className="px-6 py-3 bg-amber-50/70 border-b border-amber-100">
            <p className="text-xs font-medium text-amber-900 mb-1.5">
              {remaining === 0
                ? 'Bravo ! Vous bénéficiez de la livraison offerte.'
                : `Plus que ${formatPrice(remaining, cartTotals.currency)} pour la livraison gratuite.`}
            </p>
            <div className="w-full h-1.5 bg-amber-200/70 rounded-full overflow-hidden">
              <div
                className="h-full bg-amber-600 rounded-full transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-12">
              <div className="w-14 h-14 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center mb-3">
                <ShoppingBag className="w-7 h-7" />
              </div>
              <p className="font-semibold text-stone-900 mb-1">Votre panier est vide</p>
              <p className="text-xs text-stone-500 max-w-xs">
                Ajoutez des articles depuis le catalogue pour commencer votre commande.
              </p>
            </div>
          ) : (
            cart.map((item, idx) => {
              const prod = products.find((p) => p.id === item.productId);
              if (!prod) return null;
              return (
                <div
                  key={`${item.productId}-${item.option}`}
                  className="flex gap-3.5 pb-4 border-b border-stone-100 last:border-0"
                >
                  <img
                    src={prod.image}
                    alt={prod.name}
                    className="w-20 h-20 rounded-xl object-cover bg-stone-100 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-sm font-semibold text-stone-900 truncate">{prod.name}</h4>
                      <button
                        type="button"
                        onClick={() => removeCartItem(idx)}
                        className="text-stone-400 hover:text-rose-600 transition"
                        aria-label="Retirer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="text-xs text-stone-500 mt-0.5">
                      {prod.shop?.name ? `${prod.shop.name} • ` : ''}
                      {item.option || 'Standard'}
                    </p>
                    <div className="flex items-center justify-between mt-2.5">
                      <div className="inline-flex items-center border border-stone-200 rounded-lg bg-white">
                        <button
                          type="button"
                          onClick={() => updateCartQty(idx, -1)}
                          className="w-7 h-7 flex items-center justify-center text-stone-600 hover:bg-stone-100 rounded-l-lg"
                        >
                          -
                        </button>
                        <span className="w-8 text-center text-xs font-semibold">{item.qty}</span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(idx, 1)}
                          className="w-7 h-7 flex items-center justify-center text-stone-600 hover:bg-stone-100 rounded-r-lg"
                        >
                          +
                        </button>
                      </div>
                      <span className="text-sm font-bold text-stone-900">
                        {formatPrice(prod.price * item.qty, prod.currency)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {cart.length > 0 && (
          <div className="border-t border-stone-200 px-6 py-4 bg-stone-50 space-y-3">
            {cartTotals.mixedCurrencies && (
              <div className="flex items-start gap-2 text-xs bg-amber-50 text-amber-900 border border-amber-200 rounded-xl p-3">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Votre panier mélange plusieurs devises. Commandez les articles d’une même devise à la fois.
                </span>
              </div>
            )}

            <div className="space-y-1.5 text-sm pt-1">
              <div className="flex justify-between text-stone-600">
                <span>Sous-total</span>
                <span>{formatPrice(cartTotals.subtotal, cartTotals.currency)}</span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>Livraison</span>
                <span>
                  {cartTotals.shipping === 0
                    ? 'Offerte'
                    : formatPrice(cartTotals.shipping, cartTotals.currency)}
                </span>
              </div>
              {cartTotals.shipping > 0 && (
                <p className="text-[11px] text-stone-500 text-right">
                  2 000 FCFA pour Bingerville, Port-Bouët et Anyama
                </p>
              )}
              <div className="flex justify-between text-base font-bold text-stone-900 pt-2 border-t border-stone-200">
                <span>Total</span>
                <span>{formatPrice(cartTotals.total, cartTotals.currency)}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={cartTotals.mixedCurrencies}
              onClick={() => {
                setCartOpen(false);
                setCheckoutOpen(true);
              }}
              className="w-full py-3.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:bg-stone-300 disabled:cursor-not-allowed text-white font-semibold text-sm transition shadow-sm flex items-center justify-center gap-2"
            >
              <span>Commander maintenant</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
