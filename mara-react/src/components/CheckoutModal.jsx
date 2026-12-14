import React, { useEffect, useState } from 'react';
import { AlertCircle, Banknote, CheckCircle2, Loader2, MessageCircle, ShieldCheck, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { formatPrice } from '../utils/format';
import { buildWhatsAppOrderUrl, DISPLAY_PHONE, TEL_HREF } from '../utils/whatsapp';

export default function CheckoutModal() {
  const {
    shops,
    checkoutOpen,
    setCheckoutOpen,
    cartTotals,
    estimateShippingForCity,
    placeOrder,
    refreshCatalog,
  } = useStore();
  const [customerName, setCustomerName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmedResult, setConfirmedResult] = useState(null);
  const [waUrl, setWaUrl] = useState('');

  // Ensure shop zone rates are always up-to-date when opening checkout
  useEffect(() => {
    if (checkoutOpen && shops.some((s) => !Array.isArray(s.shippingZoneRates))) {
      refreshCatalog();
    }
  }, [checkoutOpen, shops, refreshCatalog]);

  if (!checkoutOpen) return null;

  const dynamicShipping = estimateShippingForCity(city);
  const isSpecialZone = dynamicShipping > cartTotals.shipping;
  const dynamicTotal = cartTotals.subtotal + dynamicShipping;

  const handleClose = () => {
    setCheckoutOpen(false);
    setConfirmedResult(null);
    setErrorMsg('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!customerName.trim() || !phone.trim() || !city.trim() || !address.trim()) return;

    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await placeOrder({
        customerName: customerName.trim(),
        email: email.trim() || undefined,
        phone: phone.trim(),
        city: city.trim(),
        address: address.trim(),
        paymentMethod: 'COD',
      });

      const allItems = res.order.subOrders.flatMap((so) =>
        so.items.map((it) => ({
          name: it.titleSnapshot,
          option: it.variantSnapshot,
          price: it.unitPriceCents,
          qty: it.quantity,
        }))
      );

      const url = buildWhatsAppOrderUrl({
        orderId: res.order.orderNumber,
        customerName: customerName.trim(),
        phone: phone.trim(),
        address: address.trim(),
        city: city.trim(),
        paymentMethod: 'À la livraison',
        currency: res.order.currency,
        items: allItems,
        subtotal: res.order.subtotalCents,
        shipping: res.order.shippingCents,
        total: res.order.totalCents,
      });

      setConfirmedResult({
        ...res,
        customerName: customerName.trim(),
        city: city.trim(),
        address: address.trim(),
      });
      setWaUrl(url);
      setCustomerName('');
      setEmail('');
      setPhone('');
      setCity('');
      setAddress('');
    } catch (err) {
      setErrorMsg(err.message || 'Erreur lors de la validation de la commande.');
      if (err.code === 'INSUFFICIENT_STOCK') {
        refreshCatalog();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/60 backdrop-blur-sm">
      <div className="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-2xl p-6 sm:p-7 relative">
        <button
          type="button"
          onClick={handleClose}
          className="absolute top-4 right-4 w-9 h-9 rounded-full hover:bg-stone-100 text-stone-600 flex items-center justify-center transition"
          aria-label="Fermer"
        >
          <X className="w-5 h-5" />
        </button>

        {!confirmedResult ? (
          <>
            <h2 className="text-xl font-bold text-stone-900 mb-1">Finaliser la commande</h2>
            <p className="text-xs text-stone-500 mb-5">
              Stock vérifié et décrémenté de façon atomique sur le serveur et dans le README.md vendeur.
            </p>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Nom complet *
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Ex: Aminata Koné"
                    className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Email (optionnel)
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="client@exemple.com"
                    className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Téléphone *
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Ex: +225 07 00 00 00 00"
                    className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Commune / Ville *
                  </label>
                  <input
                    type="text"
                    required
                    list="mara-communes-list"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Ex: Cocody, Bingerville, Port-Bouët..."
                    className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
                  />
                  <datalist id="mara-communes-list">
                    <option value="Cocody" />
                    <option value="Yopougon" />
                    <option value="Marcory" />
                    <option value="Plateau" />
                    <option value="Treichville" />
                    <option value="Koumassi" />
                    <option value="Abobo" />
                    <option value="Adjamé" />
                    <option value="Bingerville" />
                    <option value="Port-Bouët" />
                    <option value="Anyama" />
                  </datalist>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                    {['Bingerville', 'Port-Bouët', 'Anyama'].map((z) => (
                      <button
                        key={z}
                        type="button"
                        onClick={() => setCity(z)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border transition ${
                          city.trim().toLowerCase() === z.toLowerCase()
                            ? 'bg-amber-700 text-white border-amber-700'
                            : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                        }`}
                      >
                        {z} (2 000 F)
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Adresse précise de livraison *
                </label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Quartier, rue, repère..."
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
                />
              </div>

              <div className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-3">
                <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                  <Banknote className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-stone-900">Paiement à la livraison</p>
                  <p className="text-[11px] text-stone-600">
                    Vous réglez directement à la réception de votre commande.
                  </p>
                </div>
              </div>

              {errorMsg && (
                <div className="flex items-start gap-2 text-xs bg-rose-50 text-rose-800 border border-rose-200 rounded-xl p-3">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="bg-stone-50 rounded-2xl p-4 border border-stone-200 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-stone-600">
                  <span>Sous-total ({cartTotals.itemCount} article{cartTotals.itemCount > 1 ? 's' : ''})</span>
                  <span>{formatPrice(cartTotals.subtotal, cartTotals.currency)}</span>
                </div>
                <div className="flex items-center justify-between text-xs text-stone-600">
                  <span>Livraison{city.trim() ? ` (${city.trim()})` : ''}</span>
                  <span className={`font-semibold ${isSpecialZone ? 'text-amber-700' : 'text-stone-800'}`}>
                    {dynamicShipping === 0
                      ? 'Offerte'
                      : formatPrice(dynamicShipping, cartTotals.currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-stone-200">
                  <span className="text-xs font-semibold text-stone-700">Montant total à régler</span>
                  <span className="text-lg font-bold text-stone-900">
                    {formatPrice(dynamicTotal, cartTotals.currency)}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3.5 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:bg-stone-400 text-white font-semibold text-sm transition shadow-sm flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Validation transactionnelle...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>Confirmer la commande</span>
                  </>
                )}
              </button>
            </form>
          </>
        ) : (
          <div className="text-center py-4">
            <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <h2 className="text-2xl font-bold text-stone-900 mb-2">Commande enregistrée !</h2>
            <p className="text-sm text-stone-600 mb-4">
              Merci <span className="font-semibold text-stone-900">{confirmedResult.customerName}</span>.
              Votre commande{' '}
              <span className="font-mono font-bold text-amber-700">
                {confirmedResult.order.orderNumber}
              </span>{' '}
              a été traitée.
            </p>
            <div className="bg-stone-50 rounded-2xl p-4 text-left text-xs text-stone-600 space-y-1.5 mb-5 border border-stone-200">
              <div className="flex justify-between">
                <span>Livraison :</span>
                <span className="font-medium text-stone-900">
                  {confirmedResult.address}, {confirmedResult.city}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Frais de livraison :</span>
                <span className="font-medium text-stone-900">
                  {confirmedResult.order.shippingCents === 0
                    ? 'Offerte'
                    : formatPrice(confirmedResult.order.shippingCents, confirmedResult.order.currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Paiement :</span>
                <span className="font-medium text-stone-900">À la livraison</span>
              </div>
              <div className="flex justify-between">
                <span>Total :</span>
                <span className="font-bold text-stone-900">
                  {formatPrice(confirmedResult.order.totalCents, confirmedResult.order.currency)}
                </span>
              </div>
              {confirmedResult.syncResults?.length > 0 && (
                <div className="pt-1.5 border-t border-stone-200 text-emerald-700 font-medium">
                  Stock README.md mis à jour ({confirmedResult.syncResults.filter((s) => s.status === 'SYNCED').length}/{confirmedResult.syncResults.length} boutique(s))
                </div>
              )}
            </div>

            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition shadow-sm flex items-center justify-center gap-2 mb-2.5"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Partager le récapitulatif sur WhatsApp</span>
              </a>
            )}

            <p className="text-xs text-stone-500 mb-4">
              Une question ? Contactez-nous au{' '}
              <a href={TEL_HREF} className="font-semibold text-amber-700 hover:underline">
                {DISPLAY_PHONE}
              </a>
              .
            </p>
            <button
              type="button"
              onClick={handleClose}
              className="w-full py-3 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-sm font-semibold transition"
            >
              Continuer mes achats
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
