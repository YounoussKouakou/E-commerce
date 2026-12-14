import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, resolveAssetUrl } from '../utils/api';
import { normalizeText, stripHtml } from '../utils/format';

const CART_STORAGE_KEY = 'mara_boutique_cart_v2';
const AUTH_TOKEN_KEY = 'mara_boutique_auth_token_v1';
const SESSION_ID_KEY = 'mara_boutique_session_id_v1';

const StoreContext = createContext(null);

function getOrCreateSessionId() {
  try {
    let id = localStorage.getItem(SESSION_ID_KEY);
    if (!id) {
      id = `cart-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(SESSION_ID_KEY, id);
    }
    return id;
  } catch {
    return `cart-${Date.now()}`;
  }
}

function loadBuyerPrefs() {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function mapApiProduct(p) {
  return {
    id: p.id,
    sku: p.sku,
    name: p.title,
    variant: p.variant,
    options: p.variant ? [p.variant] : ['Standard'],
    category: p.category || 'Général',
    price: p.priceCents,
    currency: p.shop?.currency || 'XOF',
    stock: p.sellableStock,
    image: resolveAssetUrl(p.imageUrl),
    description: stripHtml(p.descriptionHtml) || p.variant || `${p.category} — SKU ${p.sku}`,
    descriptionHtml: p.descriptionHtml || '',
    shopId: p.shopId,
    shop: p.shop || null,
  };
}

function editDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function cityMatchesZone(city, zone) {
  const normCity = normalizeText(city || '').replace(/[^a-z0-9]+/g, ' ').trim();
  const compactCity = normCity.replace(/\s+/g, '');
  const normZone = normalizeText(zone || '').replace(/[^a-z0-9]+/g, ' ').trim();
  const compactZone = normZone.replace(/\s+/g, '');
  if (!normCity || !normZone) return false;
  if (normCity.includes(normZone) || compactCity.includes(compactZone)) return true;

  const maxDist = compactZone.length >= 9 ? 2 : compactZone.length >= 6 ? 1 : 0;
  if (maxDist === 0) return false;
  if (editDistance(compactCity, compactZone) <= maxDist) return true;
  return normCity
    .split(' ')
    .filter((t) => t.length >= 5)
    .some((tok) => editDistance(tok, compactZone) <= maxDist);
}

export function StoreProvider({ children }) {
  const initialPrefs = useMemo(() => loadBuyerPrefs(), []);
  const cartSessionId = useMemo(() => getOrCreateSessionId(), []);

  // Live data from backend (zero mock data)
  const [shops, setShops] = useState([]);
  const [products, setProducts] = useState([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState('');

  // Buyer local UI state (cart + favorites only)
  const [cart, setCart] = useState(Array.isArray(initialPrefs.cart) ? initialPrefs.cart : []);
  const [favorites, setFavorites] = useState(
    Array.isArray(initialPrefs.favorites) ? initialPrefs.favorites : []
  );

  // Navigation & filters
  const [view, setView] = useState('shop'); // 'shop' | 'admin'
  const [selectedCategory, setSelectedCategory] = useState('Tous');
  const [selectedShopSlug, setSelectedShopSlug] = useState('Tous');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('newest');
  const [onlyFavorites, setOnlyFavorites] = useState(false);

  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [activeProductId, setActiveProductId] = useState(null);

  // Real Seller Auth state (JWT)
  const [authToken, setAuthToken] = useState(() => {
    try {
      return localStorage.getItem(AUTH_TOKEN_KEY) || '';
    } catch {
      return '';
    }
  });
  const [currentUser, setCurrentUser] = useState(null);
  const [adminLoginOpen, setAdminLoginOpen] = useState(false);
  const [toasts, setToasts] = useState([]);

  const showToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  }, []);

  const refreshCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    setCatalogError('');
    try {
      const [shopsRes, productsRes] = await Promise.all([api.getShops(), api.getProducts()]);
      setShops(shopsRes.shops || []);
      setProducts((productsRes.products || []).map(mapApiProduct));
    } catch (err) {
      setCatalogError(err.message || 'Impossible de joindre le serveur API.');
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  useEffect(() => {
    refreshCatalog();
  }, [refreshCatalog]);

  // Verify existing JWT session on startup
  useEffect(() => {
    if (!authToken) {
      setCurrentUser(null);
      return;
    }
    let cancelled = false;
    api
      .me(authToken)
      .then((res) => {
        if (!cancelled) setCurrentUser(res.user);
      })
      .catch(() => {
        if (!cancelled) {
          setAuthToken('');
          setCurrentUser(null);
          try {
            localStorage.removeItem(AUTH_TOKEN_KEY);
          } catch {
            // ignore
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authToken]);

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify({ cart, favorites }));
    } catch {
      // ignore
    }
  }, [cart, favorites]);

  useEffect(() => {
    const checkHash = () => {
      if (window.location.hash === '#admin') {
        if (currentUser) setView('admin');
        else setAdminLoginOpen(true);
      }
    };
    checkHash();
    window.addEventListener('hashchange', checkHash);
    return () => window.removeEventListener('hashchange', checkHash);
  }, [currentUser]);

  const categories = useMemo(
    () => ['Tous', ...Array.from(new Set(products.map((p) => p.category)))],
    [products]
  );

  const filteredProducts = useMemo(() => {
    let list = [...products];
    if (onlyFavorites) {
      list = list.filter((p) => favorites.includes(p.id));
    }
    if (selectedShopSlug !== 'Tous') {
      list = list.filter((p) => p.shop?.slug === selectedShopSlug);
    }
    if (selectedCategory !== 'Tous') {
      list = list.filter((p) => p.category === selectedCategory);
    }
    if (searchQuery.trim()) {
      const q = normalizeText(searchQuery.trim());
      list = list.filter(
        (p) =>
          normalizeText(p.name).includes(q) ||
          normalizeText(p.sku).includes(q) ||
          normalizeText(p.category).includes(q) ||
          normalizeText(p.description).includes(q) ||
          normalizeText(p.shop?.name || '').includes(q)
      );
    }
    if (sortBy === 'price-asc') list.sort((a, b) => a.price - b.price);
    else if (sortBy === 'price-desc') list.sort((a, b) => b.price - a.price);
    return list;
  }, [products, onlyFavorites, favorites, selectedShopSlug, selectedCategory, searchQuery, sortBy]);

  const shopById = useMemo(() => new Map(shops.map((s) => [s.id, s])), [shops]);

  const estimateShippingForCity = useCallback(
    (city) => {
      const subtotalByShop = new Map();

      cart.forEach((item) => {
        const prod = products.find((p) => p.id === item.productId);
        if (prod) {
          subtotalByShop.set(
            prod.shopId,
            (subtotalByShop.get(prod.shopId) || 0) + prod.price * item.qty
          );
        }
      });

      let shipping = 0;
      for (const [shopId, shopSub] of subtotalByShop.entries()) {
        const shop = shopById.get(shopId);
        if (!shop) continue;
        if (shop.shippingFreeOverCents != null && shopSub >= shop.shippingFreeOverCents) {
          continue;
        }
        let matchedRate = null;
        if (city && city.trim() && Array.isArray(shop.shippingZoneRates)) {
          for (const rule of shop.shippingZoneRates) {
            const matched = (rule.zones || []).some((z) => cityMatchesZone(city, z));
            if (matched && typeof rule.rateCents === 'number') {
              matchedRate = rule.rateCents;
              break;
            }
          }
        }
        shipping += matchedRate !== null ? matchedRate : shop.shippingFlatCents || 0;
      }
      return shipping;
    },
    [cart, products, shopById]
  );

  const cartTotals = useMemo(() => {
    let subtotal = 0;
    let itemCount = 0;
    const subtotalByShop = new Map();
    const currencies = new Set();

    cart.forEach((item) => {
      const prod = products.find((p) => p.id === item.productId);
      if (prod) {
        const lineTotal = prod.price * item.qty;
        subtotal += lineTotal;
        itemCount += item.qty;
        currencies.add(prod.currency);
        subtotalByShop.set(prod.shopId, (subtotalByShop.get(prod.shopId) || 0) + lineTotal);
      }
    });

    let shipping = 0;
    let freeOver = null;
    for (const [shopId, shopSub] of subtotalByShop.entries()) {
      const shop = shopById.get(shopId);
      if (!shop) continue;
      if (subtotalByShop.size === 1 && shop.shippingFreeOverCents != null) {
        freeOver = shop.shippingFreeOverCents;
      }
      const isFree =
        shop.shippingFreeOverCents != null && shopSub >= shop.shippingFreeOverCents;
      shipping += isFree ? 0 : shop.shippingFlatCents || 0;
    }

    const currency = currencies.size === 1 ? Array.from(currencies)[0] : 'XOF';
    const mixedCurrencies = currencies.size > 1;
    const total = subtotal + shipping;

    return {
      subtotal,
      shipping,
      total,
      itemCount,
      currency,
      mixedCurrencies,
      freeOver,
    };
  }, [cart, products, shopById]);

  const toggleFavorite = (productId) => {
    setFavorites((prev) => {
      const exists = prev.includes(productId);
      showToast(exists ? 'Retiré des favoris' : 'Ajouté aux favoris', exists ? 'info' : 'success');
      return exists ? prev.filter((id) => id !== productId) : [...prev, productId];
    });
  };

  const addToCart = (productId, option = null, qty = 1) => {
    const prod = products.find((p) => p.id === productId);
    if (!prod || prod.stock <= 0) {
      showToast('Article en rupture de stock', 'error');
      return;
    }
    const chosenOption = option || prod.options?.[0] || 'Standard';
    const currentInCart = cart
      .filter((c) => c.productId === productId)
      .reduce((acc, c) => acc + c.qty, 0);

    if (currentInCart + qty > prod.stock) {
      showToast(`Stock disponible limité à ${prod.stock} unité(s)`, 'error');
      return;
    }

    setCart((prev) => {
      const idx = prev.findIndex((c) => c.productId === productId && c.option === chosenOption);
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? { ...c, qty: c.qty + qty } : c));
      }
      return [...prev, { productId, option: chosenOption, qty }];
    });
    showToast(`${prod.name} ajouté au panier`);
  };

  const updateCartQty = (index, delta) => {
    setCart((prev) => {
      const target = prev[index];
      if (!target) return prev;
      const prod = products.find((p) => p.id === target.productId);
      if (delta > 0) {
        const totalForProd = prev
          .filter((c) => c.productId === target.productId)
          .reduce((acc, c) => acc + c.qty, 0);
        if (!prod || totalForProd >= prod.stock) {
          showToast('Stock maximum atteint', 'error');
          return prev;
        }
        return prev.map((c, i) => (i === index ? { ...c, qty: c.qty + 1 } : c));
      }
      if (target.qty <= 1) return prev.filter((_, i) => i !== index);
      return prev.map((c, i) => (i === index ? { ...c, qty: c.qty - 1 } : c));
    });
  };

  const removeCartItem = (index) => {
    setCart((prev) => prev.filter((_, i) => i !== index));
  };

  const placeOrder = async ({ customerName, email, phone, city, address, paymentMethod }) => {
    const items = cart.map((c) => ({ productId: c.productId, quantity: c.qty }));
    const res = await api.checkout(
      {
        cartSessionId,
        buyerEmail: email || undefined,
        buyerName: customerName,
        buyerPhone: phone,
        shippingAddress: { city, address },
        paymentMethod,
        items,
      },
      {
        token: authToken || undefined,
        idempotencyKey: `${cartSessionId}-${Date.now()}`,
      }
    );

    setCart([]);
    await refreshCatalog();
    showToast(`Commande ${res.order.orderNumber} confirmée`);
    return res;
  };

  // Real Seller Auth actions
  const persistAuth = (token, user) => {
    setAuthToken(token);
    setCurrentUser(user);
    try {
      localStorage.setItem(AUTH_TOKEN_KEY, token);
    } catch {
      // ignore
    }
  };

  const loginSeller = async (email, password) => {
    const res = await api.login({ email, password });
    persistAuth(res.token, res.user);
    setAdminLoginOpen(false);
    setView('admin');
    showToast(`Bienvenue ${res.user.name}`);
    return res.user;
  };

  const registerSeller = async ({ name, email, password }) => {
    const res = await api.register({ name, email, password, role: 'SELLER' });
    persistAuth(res.token, res.user);
    setAdminLoginOpen(false);
    setView('admin');
    showToast('Compte vendeur créé');
    return res.user;
  };

  const logoutSeller = () => {
    setAuthToken('');
    setCurrentUser(null);
    setView('shop');
    try {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      if (window.location.hash === '#admin') {
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch {
      // ignore
    }
    showToast('Déconnecté de l’espace vendeur', 'info');
  };

  const unlockAdmin = async (email, password) => {
    try {
      const res = await api.adminLogin({ email, password });
      persistAuth(res.token, res.user);
      setAdminLoginOpen(false);
      setView('admin');
      showToast('Espace admin déverrouillé');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || 'Identifiants incorrects.' };
    }
  };

  const lockAdmin = async () => {
    if (authToken) {
      try {
        await api.logout(authToken);
      } catch {
        // Proceed with local cleanup even if token already expired
      }
    }
    logoutSeller();
  };

  const changeAdminCode = async (currentCode, newCode) => {
    if (newCode.trim().length < 8) {
      return { ok: false, error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' };
    }
    try {
      const res = await api.changePassword(authToken, currentCode, newCode);
      if (res.token && currentUser) {
        persistAuth(res.token, currentUser);
      }
      showToast('Mot de passe mis à jour et anciennes sessions révoquées');
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || 'Le mot de passe actuel est incorrect.' };
    }
  };

  const requestAdminAccess = () => {
    if (currentUser) {
      setView('admin');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setAdminLoginOpen(true);
    }
  };

  const activeProduct = useMemo(
    () => products.find((p) => p.id === activeProductId) || null,
    [products, activeProductId]
  );

  return (
    <StoreContext.Provider
      value={{
        shops,
        products,
        loadingCatalog,
        catalogError,
        refreshCatalog,
        filteredProducts,
        categories,
        cart,
        cartTotals,
        estimateShippingForCity,
        favorites,
        view,
        setView,
        selectedCategory,
        setSelectedCategory,
        selectedShopSlug,
        setSelectedShopSlug,
        searchQuery,
        setSearchQuery,
        sortBy,
        setSortBy,
        onlyFavorites,
        setOnlyFavorites,
        cartOpen,
        setCartOpen,
        checkoutOpen,
        setCheckoutOpen,
        activeProduct,
        setActiveProductId,
        authToken,
        currentUser,
        adminLoginOpen,
        setAdminLoginOpen,
        toasts,
        showToast,
        toggleFavorite,
        addToCart,
        updateCartQty,
        removeCartItem,
        placeOrder,
        loginSeller,
        registerSeller,
        logoutSeller,
        unlockAdmin,
        lockAdmin,
        changeAdminCode,
        adminUnlocked: Boolean(currentUser),
        requestAdminAccess,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
