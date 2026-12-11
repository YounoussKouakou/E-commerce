import React from 'react';
import {
  AlertCircle,
  FileCode2,
  Heart,
  Loader2,
  PackageSearch,
  RefreshCw,
  Search,
  Store,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import ProductCard from './ProductCard';

export default function Catalog() {
  const {
    shops,
    products,
    loadingCatalog,
    catalogError,
    refreshCatalog,
    filteredProducts,
    categories,
    selectedCategory,
    setSelectedCategory,
    selectedShopSlug,
    setSelectedShopSlug,
    sortBy,
    setSortBy,
    onlyFavorites,
    setOnlyFavorites,
    searchQuery,
    setSearchQuery,
    requestAdminAccess,
  } = useStore();

  const resetAll = () => {
    setSelectedCategory('Tous');
    setSelectedShopSlug('Tous');
    setSearchQuery('');
    setOnlyFavorites(false);
  };

  return (
    <section id="catalogue" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-16">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-900">
            Catalogue synchronisé
          </h2>
          <p className="text-sm text-stone-500 mt-1">
            Stock temps réel piloté depuis le fichier <code className="font-mono text-xs bg-stone-100 px-1.5 py-0.5 rounded">README.md</code> des vendeurs
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-medium text-stone-500">
            {filteredProducts.length} article{filteredProducts.length > 1 ? 's' : ''}
          </span>
          <button
            type="button"
            onClick={refreshCatalog}
            className="inline-flex items-center gap-1.5 text-xs font-medium bg-white border border-stone-200 hover:bg-stone-50 rounded-xl px-3 py-2 text-stone-700 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingCatalog ? 'animate-spin' : ''}`} />
            <span>Actualiser</span>
          </button>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Trier les articles"
            className="text-sm bg-white border border-stone-200 rounded-xl px-3.5 py-2 text-stone-700 focus:outline-none focus:border-amber-600 cursor-pointer"
          >
            <option value="newest">Nouveautés</option>
            <option value="price-asc">Prix : Croissant</option>
            <option value="price-desc">Prix : Décroissant</option>
          </select>
        </div>
      </div>

      {/* Shop Filter Pills (multi-vendor) */}
      {shops.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-2 mb-3">
          <button
            type="button"
            onClick={() => setSelectedShopSlug('Tous')}
            className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border transition ${
              selectedShopSlug === 'Tous'
                ? 'bg-amber-700 text-white border-amber-700'
                : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
            }`}
          >
            <Store className="w-3.5 h-3.5" />
            <span>Toutes les boutiques ({shops.length})</span>
          </button>
          {shops.map((shop) => (
            <button
              key={shop.id}
              type="button"
              onClick={() => setSelectedShopSlug(shop.slug)}
              className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium border transition ${
                selectedShopSlug === shop.slug
                  ? 'bg-amber-700 text-white border-amber-700'
                  : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
              }`}
            >
              {shop.name}
            </button>
          ))}
        </div>
      )}

      {/* Categories */}
      {categories.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-2 mb-6">
          {categories.map((cat) => {
            const active = cat === selectedCategory;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`shrink-0 px-4 py-2 rounded-full text-xs sm:text-sm font-medium border transition ${
                  active
                    ? 'bg-stone-900 text-white border-stone-900'
                    : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      )}

      {/* Active Banners */}
      {onlyFavorites && (
        <div className="mb-6 bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-rose-800 text-sm font-medium">
            <Heart className="w-4 h-4 fill-rose-600 text-rose-600" />
            <span>Affichage de vos articles favoris uniquement</span>
          </div>
          <button
            type="button"
            onClick={() => setOnlyFavorites(false)}
            className="text-xs font-semibold text-rose-700 hover:underline"
          >
            Voir tout le catalogue
          </button>
        </div>
      )}

      {searchQuery.trim() && (
        <div className="mb-6 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-amber-900 text-sm font-medium">
            <Search className="w-4 h-4 text-amber-700" />
            <span>
              Résultats pour « <strong>{searchQuery.trim()}</strong> »
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="text-xs font-semibold text-amber-800 hover:underline"
          >
            Effacer la recherche
          </button>
        </div>
      )}

      {/* Loading / Error / Empty / Grid */}
      {loadingCatalog ? (
        <div className="text-center py-16 bg-white rounded-3xl border border-stone-200">
          <Loader2 className="w-8 h-8 animate-spin text-amber-700 mx-auto mb-3" />
          <p className="text-sm font-medium text-stone-600">Chargement du catalogue en direct...</p>
        </div>
      ) : catalogError ? (
        <div className="text-center py-14 bg-white rounded-3xl border border-rose-200 px-6">
          <AlertCircle className="w-9 h-9 text-rose-600 mx-auto mb-3" />
          <h3 className="text-lg font-semibold text-stone-900 mb-1">Backend indisponible</h3>
          <p className="text-sm text-stone-600 mb-5">{catalogError}</p>
          <button
            type="button"
            onClick={refreshCatalog}
            className="px-5 py-2.5 rounded-full bg-stone-900 text-white text-sm font-medium hover:bg-stone-800 transition"
          >
            Réessayer
          </button>
        </div>
      ) : products.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-3xl border border-stone-200 px-6">
          <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto mb-4">
            <FileCode2 className="w-7 h-7" />
          </div>
          <h3 className="text-lg font-semibold text-stone-900 mb-1">
            Aucune boutique synchronisée pour le moment
          </h3>
          <p className="text-sm text-stone-500 max-w-md mx-auto mb-5">
            Ce catalogue fonctionne sans données fictives. Connectez un fichier{' '}
            <code className="font-mono text-xs bg-stone-100 px-1.5 py-0.5 rounded">README.md</code>{' '}
            vendeur (fichier local ou dépôt GitHub) depuis l’Espace Vendeur pour publier vos produits.
          </p>
          <button
            type="button"
            onClick={requestAdminAccess}
            className="px-5 py-2.5 rounded-full bg-amber-700 text-white text-sm font-semibold hover:bg-amber-800 transition"
          >
            Ouvrir l’Espace Vendeur
          </button>
        </div>
      ) : filteredProducts.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-3xl border border-stone-200">
          <div className="w-14 h-14 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center mx-auto mb-4">
            <PackageSearch className="w-7 h-7" />
          </div>
          <h3 className="text-lg font-semibold text-stone-900 mb-1">Aucun article trouvé</h3>
          <p className="text-sm text-stone-500 mb-5">
            Essayez de modifier votre recherche ou vos filtres.
          </p>
          <button
            type="button"
            onClick={resetAll}
            className="px-5 py-2.5 rounded-full bg-stone-900 text-white text-sm font-medium hover:bg-stone-800 transition"
          >
            Réinitialiser les filtres
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredProducts.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      )}
    </section>
  );
}
