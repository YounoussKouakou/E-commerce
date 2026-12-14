import React from 'react';
import { Heart, ShoppingBag } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { formatPrice } from '../utils/format';

export default function ProductCard({ product }) {
  const { favorites, toggleFavorite, addToCart, setActiveProductId } = useStore();
  const isFav = favorites.includes(product.id);
  const outOfStock = product.stock <= 0;

  return (
    <article className="group bg-white rounded-3xl border border-stone-200/90 overflow-hidden shadow-sm hover:shadow-md transition flex flex-col">
      <div
        onClick={() => setActiveProductId(product.id)}
        className="relative aspect-[4/3] bg-stone-100 overflow-hidden cursor-pointer"
      >
        <img
          src={product.image}
          alt={product.name}
          loading="lazy"
          onError={(e) => {
            e.currentTarget.onerror = null;
            e.currentTarget.src = '/images/logo-mara.jpg';
          }}
          className="w-full h-full object-cover group-hover:scale-105 transition duration-500"
        />
        {product.shop?.name && (
          <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full text-[11px] font-bold bg-stone-900/85 text-white">
            {product.shop.name}
          </span>
        )}
        {outOfStock && (
          <span className="absolute bottom-3 left-3 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-600 text-white">
            Rupture de stock
          </span>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleFavorite(product.id);
          }}
          aria-label="Ajouter aux favoris"
          className="absolute top-3 right-3 w-9 h-9 rounded-full bg-white/90 hover:bg-white shadow-sm flex items-center justify-center transition"
        >
          <Heart
            className={`w-4 h-4 ${isFav ? 'fill-rose-600 text-rose-600' : 'text-stone-600'}`}
          />
        </button>
      </div>

      <div className="p-5 flex-1 flex flex-col">
        <div className="flex items-center justify-between gap-2 text-xs text-stone-500 mb-1.5">
          <span className="font-medium text-amber-700">{product.category}</span>
          <span className="font-mono text-[11px] text-stone-400">{product.sku}</span>
        </div>

        <h3
          onClick={() => setActiveProductId(product.id)}
          className="font-bold text-stone-900 text-base leading-snug mb-1.5 cursor-pointer hover:text-amber-700 transition"
        >
          {product.name}
        </h3>
        <p className="text-xs text-stone-500 line-clamp-2 mb-4 flex-1">{product.description}</p>

        <div className="flex items-baseline justify-between gap-2 mb-4">
          <span className="text-lg font-bold text-stone-900">
            {formatPrice(product.price, product.currency)}
          </span>
          <span
            className={`text-[11px] ${outOfStock ? 'text-rose-600 font-semibold' : 'text-stone-400'}`}
          >
            {outOfStock ? 'Épuisé' : `${product.stock} en stock`}
          </span>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setActiveProductId(product.id)}
            className="px-3.5 py-2.5 rounded-xl border border-stone-200 hover:bg-stone-50 text-stone-700 text-xs font-semibold transition"
          >
            Détails
          </button>
          <button
            type="button"
            disabled={outOfStock}
            onClick={() => addToCart(product.id)}
            className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 ${
              outOfStock
                ? 'bg-stone-200 text-stone-400 cursor-not-allowed'
                : 'bg-stone-900 hover:bg-amber-700 text-white'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>{outOfStock ? 'Indisponible' : 'Ajouter au panier'}</span>
          </button>
        </div>
      </div>
    </article>
  );
}
