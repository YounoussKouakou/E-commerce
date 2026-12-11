import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  FileCode2,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { api } from '../utils/api';
import { formatPrice } from '../utils/format';

export default function AdminPanel() {
  const {
    authToken,
    setView,
    lockAdmin,
    changeAdminCode,
    refreshCatalog,
    showToast,
  } = useStore();

  const [shop, setShop] = useState(null);
  const [orders, setOrders] = useState([]);
  const [readmeContent, setReadmeContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('products'); // 'products' | 'orders' | 'readme'

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [codeModalOpen, setCodeModalOpen] = useState(false);
  const [savingReadme, setSavingReadme] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [form, setForm] = useState({
    name: '',
    category: 'Tech',
    price: '',
    stock: 10,
    options: 'Standard',
    description: '',
    image: '',
    imageDataUrl: '',
  });

  const [codeForm, setCodeForm] = useState({ current: '', next: '', confirm: '' });
  const [codeErr, setCodeErr] = useState('');

  const loadAdminData = useCallback(async () => {
    if (!authToken) return;
    setLoading(true);
    try {
      const shopsRes = await api.getSellerShops(authToken);
      const currentShop = shopsRes.shops?.[0] || null;
      setShop(currentShop);
      if (currentShop) {
        const [ordersRes, readmeRes] = await Promise.all([
          api.getShopOrders(authToken, currentShop.slug),
          api.getShopReadme(authToken, currentShop.slug),
        ]);
        setOrders(ordersRes.orders || []);
        setReadmeContent(readmeRes.markdown || '');
      }
    } catch (err) {
      showToast(err.message || 'Erreur lors du chargement de la boutique', 'error');
    } finally {
      setLoading(false);
    }
  }, [authToken, showToast]);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  const products = (shop?.products || []).filter((p) => p.status !== 'ARCHIVED');
  const currency = shop?.currency || 'XOF';
  const totalStock = products.reduce((acc, p) => acc + (Number(p.sellableStock) || 0), 0);
  const totalRevenue = orders
    .filter((o) => o.fulfillmentStatus !== 'REFUNDED' && o.fulfillmentStatus !== 'CANCELLED')
    .reduce((acc, o) => acc + (Number(o.subtotalCents) + Number(o.shippingCents)), 0);

  const openEditor = (prod = null) => {
    if (prod) {
      setEditingProduct(prod);
      setForm({
        name: prod.title,
        category: prod.category,
        price: currency === 'XOF' || currency === 'XAF' ? prod.priceCents : prod.priceCents / 100,
        stock: prod.stockAvailable,
        options: prod.variant || 'Standard',
        description: prod.descriptionMarkdown || '',
        image: prod.imageUrl || '',
        imageDataUrl: '',
      });
    } else {
      setEditingProduct(null);
      setForm({
        name: '',
        category: 'Tech',
        price: '',
        stock: 10,
        options: 'Standard',
        description: '',
        image: '',
        imageDataUrl: '',
      });
    }
    setEditorOpen(true);
  };

  const handleImageFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) =>
      setForm((f) => ({ ...f, imageDataUrl: String(ev.target?.result || '') }));
    reader.readAsDataURL(file);
  };

  const handleSaveProduct = async (e) => {
    e.preventDefault();
    if (!shop) return;
    setSavingProduct(true);
    try {
      const payload = {
        title: form.name.trim(),
        category: form.category.trim(),
        variant: form.options.trim() || null,
        price: Number(form.price) || 0,
        stock: Math.max(0, Number(form.stock) || 0),
        ...(form.description.trim() ? { description: form.description.trim() } : {}),
        ...(form.imageDataUrl
          ? { imageDataUrl: form.imageDataUrl }
          : form.image
          ? { imageUrl: form.image }
          : {}),
      };

      if (editingProduct) {
        await api.updateProduct(authToken, shop.slug, editingProduct.id, payload);
        showToast('Article mis à jour dans la boutique et README.md');
      } else {
        await api.createProduct(authToken, shop.slug, payload);
        showToast('Nouvel article publié et ajouté au README.md');
      }
      setEditorOpen(false);
      await Promise.all([loadAdminData(), refreshCatalog()]);
    } catch (err) {
      showToast(err.message || "Impossible d'enregistrer l'article", 'error');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!shop || !deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteProduct(authToken, shop.slug, deleteTarget.id);
      showToast('Article supprimé du catalogue et du README.md', 'info');
      setDeleteTarget(null);
      await Promise.all([loadAdminData(), refreshCatalog()]);
    } catch (err) {
      showToast(err.message || 'Erreur lors de la suppression', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleCodeSubmit = async (e) => {
    e.preventDefault();
    if (codeForm.next !== codeForm.confirm) {
      setCodeErr('La confirmation ne correspond pas au nouveau code.');
      return;
    }
    const res = await changeAdminCode(codeForm.current, codeForm.next);
    if (!res.ok) {
      setCodeErr(res.error);
      return;
    }
    setCodeErr('');
    setCodeForm({ current: '', next: '', confirm: '' });
    setCodeModalOpen(false);
  };

  const handleSaveReadme = async () => {
    if (!shop) return;
    setSavingReadme(true);
    try {
      const res = await api.updateShopReadme(authToken, shop.slug, { markdown: readmeContent });
      showToast(`README.md enregistré (${res.sync.productCount} articles synchronisés)`);
      await Promise.all([loadAdminData(), refreshCatalog()]);
    } catch (err) {
      showToast(err.message || 'Erreur dans le README.md', 'error');
    } finally {
      setSavingReadme(false);
    }
  };

  const handleManualSync = async () => {
    if (!shop) return;
    setSyncing(true);
    try {
      const res = await api.syncShop(authToken, shop.slug);
      showToast(`Stock resynchronisé depuis README.md (${res.productCount} articles)`);
      await Promise.all([loadAdminData(), refreshCatalog()]);
    } catch (err) {
      showToast(err.message || 'Échec de synchronisation', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleStatusChange = async (subOrderId, nextStatus) => {
    if (!shop) return;
    try {
      await api.updateSubOrder(authToken, shop.slug, subOrderId, {
        fulfillmentStatus: nextStatus,
      });
      showToast('Statut de commande mis à jour');
      await loadAdminData();
    } catch (err) {
      showToast(err.message || 'Erreur de mise à jour', 'error');
    }
  };

  const handleRefund = async (subOrderId) => {
    if (!shop) return;
    try {
      await api.refundSubOrder(authToken, shop.slug, subOrderId, true);
      showToast('Commande remboursée et stock rétabli dans README.md');
      await Promise.all([loadAdminData(), refreshCatalog()]);
    } catch (err) {
      showToast(err.message || 'Erreur lors du remboursement', 'error');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-16">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <span className="text-xs font-semibold uppercase tracking-widest text-amber-700">
            Espace Vendeur
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold text-stone-900 mt-0.5">
            Gestion de votre boutique
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => openEditor(null)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold transition shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>Nouvel article</span>
          </button>
          <button
            type="button"
            onClick={() => setView('shop')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-stone-200 hover:bg-stone-50 text-stone-800 text-sm font-medium transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Voir la boutique</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCodeErr('');
              setCodeModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-stone-200 hover:bg-stone-50 text-stone-800 text-sm font-medium transition"
          >
            <KeyRound className="w-4 h-4" />
            <span>Changer le code</span>
          </button>
          <button
            type="button"
            onClick={lockAdmin}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-sm font-medium transition"
          >
            <Lock className="w-4 h-4" />
            <span>Verrouiller</span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <div className="bg-white rounded-2xl p-5 border border-stone-200">
          <p className="text-xs font-medium text-stone-500">Articles en ligne</p>
          <p className="text-2xl font-bold text-stone-900 mt-1">{products.length}</p>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-stone-200">
          <p className="text-xs font-medium text-stone-500">Stock total</p>
          <p className="text-2xl font-bold text-stone-900 mt-1">{totalStock}</p>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-stone-200">
          <p className="text-xs font-medium text-stone-500">Commandes reçues</p>
          <p className="text-2xl font-bold text-stone-900 mt-1">{orders.length}</p>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-stone-200">
          <p className="text-xs font-medium text-stone-500">Chiffre d'affaires</p>
          <p className="text-2xl font-bold text-amber-700 mt-1">
            {formatPrice(totalRevenue, currency)}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-stone-200 mb-6 overflow-x-auto">
        <button
          type="button"
          onClick={() => setTab('products')}
          className={`shrink-0 px-4 py-2.5 text-sm border-b-2 transition ${
            tab === 'products'
              ? 'font-semibold border-stone-900 text-stone-900'
              : 'font-medium border-transparent text-stone-500 hover:text-stone-800'
          }`}
        >
          Catalogue d'articles
        </button>
        <button
          type="button"
          onClick={() => setTab('orders')}
          className={`shrink-0 px-4 py-2.5 text-sm border-b-2 transition ${
            tab === 'orders'
              ? 'font-semibold border-stone-900 text-stone-900'
              : 'font-medium border-transparent text-stone-500 hover:text-stone-800'
          }`}
        >
          Commandes reçues
        </button>
        <button
          type="button"
          onClick={() => setTab('readme')}
          className={`shrink-0 inline-flex items-center gap-1.5 px-4 py-2.5 text-sm border-b-2 transition ${
            tab === 'readme'
              ? 'font-semibold border-stone-900 text-stone-900'
              : 'font-medium border-transparent text-stone-500 hover:text-stone-800'
          }`}
        >
          <FileCode2 className="w-4 h-4" />
          <span>Stock README.md</span>
        </button>
      </div>

      {loading ? (
        <div className="bg-white rounded-2xl border border-stone-200 p-12 text-center">
          <Loader2 className="w-7 h-7 animate-spin text-amber-700 mx-auto" />
        </div>
      ) : tab === 'products' ? (
        <div className="bg-white rounded-2xl border border-stone-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-stone-50 border-b border-stone-200 text-xs font-semibold text-stone-500 uppercase tracking-wider">
                  <th className="py-3.5 px-4">Article</th>
                  <th className="py-3.5 px-4">Catégorie</th>
                  <th className="py-3.5 px-4">Prix</th>
                  <th className="py-3.5 px-4">Stock</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 text-sm">
                {products.map((prod) => (
                  <tr key={prod.id} className="hover:bg-stone-50/70 transition">
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-3">
                        <img
                          src={prod.imageUrl || '/images/logo-mara.jpg'}
                          alt={prod.title}
                          className="w-12 h-9 rounded-lg object-cover bg-stone-100 shrink-0"
                        />
                        <div>
                          <p className="font-semibold text-stone-900">{prod.title}</p>
                          <span className="text-[11px] font-mono text-stone-400">{prod.sku}</span>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-stone-600">{prod.category}</td>
                    <td className="py-3.5 px-4 font-semibold text-stone-900">
                      {formatPrice(prod.priceCents, currency)}
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                          prod.sellableStock > 3
                            ? 'bg-emerald-50 text-emerald-700'
                            : prod.sellableStock > 0
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {prod.sellableStock}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditor(prod)}
                          className="p-2 rounded-lg text-stone-600 hover:bg-stone-100 hover:text-stone-900 transition"
                          title="Modifier"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(prod)}
                          className="p-2 rounded-lg text-stone-500 hover:bg-rose-50 hover:text-rose-600 transition"
                          title="Supprimer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'orders' ? (
        orders.length === 0 ? (
          <div className="bg-white rounded-2xl border border-stone-200 p-10 text-center">
            <div className="w-12 h-12 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center mx-auto mb-3">
              <Receipt className="w-6 h-6" />
            </div>
            <p className="font-semibold text-stone-900 mb-1">Aucune commande pour le moment</p>
            <p className="text-xs text-stone-500">
              Les commandes passées depuis votre boutique apparaîtront ici instantanément.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((sub) => (
              <div key={sub.id} className="bg-white rounded-2xl border border-stone-200 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-100 mb-3">
                  <div>
                    <span className="font-mono font-bold text-amber-700 text-sm">
                      {sub.order.orderNumber}
                    </span>
                    <span className="text-xs text-stone-400 ml-2">
                      {new Date(sub.createdAt).toLocaleString('fr-FR')}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700">
                      {sub.fulfillmentStatus} • {sub.order.paymentMethod}
                    </span>
                    {sub.fulfillmentStatus !== 'REFUNDED' &&
                      sub.fulfillmentStatus !== 'CANCELLED' && (
                        <>
                          <select
                            value={sub.fulfillmentStatus}
                            onChange={(e) => handleStatusChange(sub.id, e.target.value)}
                            className="text-xs border border-stone-200 rounded-lg px-2 py-1 bg-white"
                          >
                            <option value="PAID" disabled>
                              Payée
                            </option>
                            <option value="PREPARING">En préparation</option>
                            <option value="SHIPPED">Expédiée</option>
                            <option value="DELIVERED">Livrée</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => handleRefund(sub.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Rembourser + Restock</span>
                          </button>
                        </>
                      )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-stone-600 mb-3">
                  <div>
                    <strong>Client :</strong> {sub.order.buyerName} ({sub.order.buyerPhone})
                  </div>
                  <div>
                    <strong>Livraison :</strong> {sub.order.shippingAddress?.address},{' '}
                    {sub.order.shippingAddress?.city}
                  </div>
                </div>
                <div className="text-xs text-stone-700 space-y-1 bg-stone-50 rounded-xl p-3 mb-3">
                  {sub.items.map((it) => (
                    <div key={it.id} className="flex justify-between">
                      <span>
                        {it.quantity}× {it.titleSnapshot}
                        {it.variantSnapshot ? ` (${it.variantSnapshot})` : ''}
                      </span>
                      <span className="font-medium">
                        {formatPrice(it.unitPriceCents * it.quantity, sub.order.currency)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end text-sm font-bold text-stone-900">
                  Total : {formatPrice(sub.subtotalCents + sub.shippingCents, sub.order.currency)}
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-stone-600">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>
                Source synchronisée :{' '}
                <code className="font-mono bg-stone-100 px-1.5 py-0.5 rounded">
                  {shop?.localReadmePath || shop?.repoFullName}
                </code>
              </span>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={syncing}
                onClick={handleManualSync}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-stone-200 hover:bg-stone-50 text-stone-800 text-xs font-semibold"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>Resynchroniser</span>
              </button>
              <button
                type="button"
                disabled={savingReadme}
                onClick={handleSaveReadme}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold"
              >
                {savingReadme ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>Enregistrer README.md</span>
              </button>
            </div>
          </div>
          <textarea
            rows={18}
            value={readmeContent}
            onChange={(e) => setReadmeContent(e.target.value)}
            spellCheck={false}
            className="w-full font-mono text-xs leading-relaxed p-4 bg-stone-950 text-stone-100 rounded-2xl border border-stone-800 focus:outline-none focus:ring-2 focus:ring-amber-600"
          />
        </div>
      )}

      {/* Product Editor Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-2xl p-6 sm:p-7 relative">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="absolute top-4 right-4 w-9 h-9 rounded-full hover:bg-stone-100 text-stone-600 flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
            <h2 className="text-xl font-bold text-stone-900 mb-4">
              {editingProduct ? "Modifier l'article" : 'Ajouter un nouvel article'}
            </h2>
            <form onSubmit={handleSaveProduct} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">Nom *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Catégorie *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Variante / Option
                  </label>
                  <input
                    type="text"
                    value={form.options}
                    onChange={(e) => setForm({ ...form, options: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Prix ({currency === 'XOF' ? 'FCFA' : currency}) *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step={currency === 'XOF' ? '100' : '0.01'}
                    value={form.price}
                    onChange={(e) => setForm({ ...form, price: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Stock *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={form.stock}
                    onChange={(e) => setForm({ ...form, stock: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Description {editingProduct ? '(laisser vide pour conserver l’actuelle)' : ''}
                </label>
                <textarea
                  rows="3"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Photo de l'article (JPG, PNG, WebP)
                </label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleImageFile}
                  className="w-full text-xs text-stone-600"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 text-sm font-medium"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingProduct}
                  className="px-5 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:bg-stone-400 text-white text-sm font-semibold inline-flex items-center gap-2"
                >
                  {savingProduct && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Enregistrer</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/60 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl text-center">
            <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto mb-3">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-stone-900 mb-1">Supprimer cet article ?</h3>
            <p className="text-sm text-stone-500 mb-5">
              « {deleteTarget.title} » sera retiré de votre catalogue et de votre README.md.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="flex-1 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 text-sm font-medium"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold"
              >
                {deleting ? 'Suppression...' : 'Supprimer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Change Admin Code Modal */}
      {codeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl max-w-sm w-full p-6 sm:p-7 shadow-2xl relative">
            <button
              type="button"
              onClick={() => setCodeModalOpen(false)}
              className="absolute top-4 right-4 w-9 h-9 rounded-full hover:bg-stone-100 text-stone-600 flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
            <h2 className="text-xl font-bold text-stone-900 mb-1">Modifier le mot de passe</h2>
            <p className="text-xs text-stone-500 mb-4">
              8 caractères minimum. Toutes les autres sessions seront immédiatement déconnectées.
            </p>
            <form onSubmit={handleCodeSubmit} className="space-y-3.5">
              <input
                type="password"
                required
                placeholder="Mot de passe actuel"
                value={codeForm.current}
                onChange={(e) => setCodeForm({ ...codeForm, current: e.target.value })}
                className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="Nouveau mot de passe (8 car. min.)"
                value={codeForm.next}
                onChange={(e) => setCodeForm({ ...codeForm, next: e.target.value })}
                className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl"
              />
              <input
                type="password"
                required
                minLength={8}
                placeholder="Confirmer le nouveau mot de passe"
                value={codeForm.confirm}
                onChange={(e) => setCodeForm({ ...codeForm, confirm: e.target.value })}
                className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl"
              />
              {codeErr && <p className="text-xs text-rose-600 font-medium">{codeErr}</p>}
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCodeModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl bg-stone-100 text-stone-700 text-sm font-medium"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold"
                >
                  Enregistrer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
