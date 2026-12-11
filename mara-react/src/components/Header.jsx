import React, { useEffect, useRef, useState } from 'react';
import { Heart, Menu, Search, ShoppingBag, Store, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { formatPrice } from '../utils/format';

export default function Header() {
  const {
    view,
    setView,
    searchQuery,
    setSearchQuery,
    filteredProducts,
    favorites,
    onlyFavorites,
    setOnlyFavorites,
    cartTotals,
    setCartOpen,
    setActiveProductId,
    requestAdminAccess,
  } = useStore();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const searchWrapRef = useRef(null);
  const tapCountRef = useRef(0);
  const tapTimerRef = useRef(null);

  useEffect(() => {
    const onDocClick = (e) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  const handleBrandClick = () => {
    tapCountRef.current += 1;
    clearTimeout(tapTimerRef.current);
    if (tapCountRef.current >= 5) {
      tapCountRef.current = 0;
      requestAdminAccess();
      return;
    }
    tapTimerRef.current = setTimeout(() => {
      tapCountRef.current = 0;
    }, 2000);
    setOnlyFavorites(false);
    setView('shop');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSearchChange = (val, showDrop) => {
    setSearchQuery(val);
    if (view !== 'shop') setView('shop');
    setDropdownOpen(showDrop && val.trim().length > 0);
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setDropdownOpen(false);
    setMobileMenuOpen(false);
    if (view !== 'shop') setView('shop');
    setTimeout(() => {
      document.getElementById('catalogue')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-stone-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 gap-3">
          {/* Brand */}
          <button
            type="button"
            onClick={handleBrandClick}
            className="flex items-center gap-2.5 text-left group shrink-0"
          >
            <img
              src="/images/logo-mara.jpg"
              alt="Logo MARA"
              className="w-10 h-10 rounded-xl object-cover shadow-sm ring-1 ring-stone-200 group-hover:scale-105 transition"
            />
            <div className="leading-tight">
              <span className="block font-bold text-base sm:text-lg tracking-tight text-stone-900">
                MARA
              </span>
              <span className="hidden sm:block text-[11px] text-stone-500 uppercase tracking-widest">
                Stock via README.md
              </span>
            </div>
          </button>

          {/* Desktop Search */}
          <div ref={searchWrapRef} className="hidden md:flex flex-1 max-w-md mx-4 relative">
            <form onSubmit={handleSearchSubmit} className="relative w-full">
              <button
                type="submit"
                aria-label="Rechercher"
                className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-amber-700 transition"
              >
                <Search className="w-4 h-4" />
              </button>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value, true)}
                onFocus={() => searchQuery.trim() && setDropdownOpen(true)}
                placeholder="Rechercher un article, SKU, boutique..."
                className="w-full pl-10 pr-9 py-2 text-sm bg-stone-100 border border-transparent rounded-full focus:bg-white focus:border-amber-600 focus:outline-none transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => handleSearchChange('', false)}
                  aria-label="Effacer la recherche"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </form>

            {dropdownOpen && searchQuery.trim() && (
              <div className="absolute left-0 right-0 top-full mt-2 bg-white rounded-2xl shadow-xl border border-stone-200 overflow-hidden z-50">
                {filteredProducts.length === 0 ? (
                  <div className="p-4 text-center text-xs text-stone-500">
                    Aucun article trouvé pour «{' '}
                    <strong className="text-stone-800">{searchQuery.trim()}</strong> »
                  </div>
                ) : (
                  <>
                    <div className="divide-y divide-stone-100 max-h-72 overflow-y-auto">
                      {filteredProducts.slice(0, 5).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setDropdownOpen(false);
                            setActiveProductId(p.id);
                          }}
                          className="w-full px-3.5 py-2.5 flex items-center gap-3 hover:bg-stone-50 text-left transition"
                        >
                          <img
                            src={p.image}
                            alt={p.name}
                            className="w-10 h-10 rounded-lg object-cover bg-stone-100 shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-stone-900 truncate">
                              {p.name}
                            </p>
                            <p className="text-[11px] text-stone-500">
                              {p.category} • {p.sku}
                            </p>
                          </div>
                          <span className="text-xs font-bold text-amber-700 shrink-0">
                            {formatPrice(p.price, p.currency)}
                          </span>
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={handleSearchSubmit}
                      className="w-full py-2.5 px-4 bg-stone-50 hover:bg-stone-100 text-xs font-semibold text-stone-800 border-t border-stone-200 transition text-center"
                    >
                      Voir {filteredProducts.length} résultat
                      {filteredProducts.length > 1 ? 's' : ''} dans le catalogue
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Nav Actions */}
          <nav className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setView('shop')}
              className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-sm font-medium transition ${
                view === 'shop'
                  ? 'bg-stone-900 text-white'
                  : 'text-stone-700 hover:bg-stone-100'
              }`}
            >
              <Store className="w-4 h-4" />
              <span>Boutique</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOnlyFavorites(!onlyFavorites);
                if (view !== 'shop') setView('shop');
                setTimeout(() => {
                  document.getElementById('catalogue')?.scrollIntoView({ behavior: 'smooth' });
                }, 50);
              }}
              className="relative inline-flex items-center justify-center w-10 h-10 rounded-full text-stone-700 hover:bg-stone-100 transition"
              aria-label="Favoris"
              title="Mes favoris"
            >
              <Heart className={`w-5 h-5 ${onlyFavorites ? 'fill-rose-600 text-rose-600' : ''}`} />
              {favorites.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {favorites.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="relative inline-flex items-center gap-2 px-3 sm:px-4 h-10 rounded-full bg-amber-700 hover:bg-amber-800 text-white text-sm font-medium transition shadow-sm"
              aria-label="Panier"
            >
              <ShoppingBag className="w-4 h-4" />
              <span className="hidden sm:inline">Panier</span>
              <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-white text-amber-800 text-xs font-bold flex items-center justify-center">
                {cartTotals.itemCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="sm:hidden inline-flex items-center justify-center w-10 h-10 rounded-full text-stone-700 hover:bg-stone-100 transition"
              aria-label="Menu"
            >
              <Menu className="w-5 h-5" />
            </button>
          </nav>
        </div>

        {/* Mobile Menu */}
        {mobileMenuOpen && (
          <div className="sm:hidden pb-4 pt-2 border-t border-stone-100 space-y-2.5">
            <form onSubmit={handleSearchSubmit} className="relative">
              <button
                type="submit"
                aria-label="Rechercher"
                className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400"
              >
                <Search className="w-4 h-4" />
              </button>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value, false)}
                placeholder="Rechercher un article..."
                className="w-full pl-10 pr-9 py-2 text-sm bg-stone-100 border border-transparent rounded-full focus:bg-white focus:border-amber-600 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => handleSearchChange('', false)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </form>
            <button
              type="button"
              onClick={() => {
                setView('shop');
                setMobileMenuOpen(false);
              }}
              className="w-full py-2 px-3 rounded-xl text-sm font-medium bg-stone-900 text-white flex items-center justify-center gap-1.5"
            >
              <Store className="w-4 h-4" /> Boutique
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
