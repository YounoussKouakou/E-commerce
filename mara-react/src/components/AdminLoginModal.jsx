import React, { useState } from 'react';
import { Loader2, Lock, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';

export default function AdminLoginModal() {
  const { adminLoginOpen, setAdminLoginOpen, unlockAdmin } = useStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (!adminLoginOpen) return null;

  const handleClose = () => {
    setAdminLoginOpen(false);
    setPassword('');
    setError('');
    if (window.location.hash === '#admin') {
      try {
        history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch {
        // ignore
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    const res = await unlockAdmin(email.trim(), password);
    setLoading(false);
    if (res.ok) {
      setPassword('');
      setError('');
    } else {
      setError(res.error || 'Identifiants incorrects.');
    }
  };

  return (
    <div
      onClick={(e) => e.target === e.currentTarget && handleClose()}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-950/60 backdrop-blur-sm"
    >
      <div className="bg-white rounded-3xl max-w-sm w-full p-6 sm:p-7 shadow-2xl relative">
        <button
          type="button"
          onClick={handleClose}
          className="absolute top-4 right-4 w-9 h-9 rounded-full hover:bg-stone-100 text-stone-600 flex items-center justify-center transition"
          aria-label="Fermer"
        >
          <X className="w-5 h-5" />
        </button>
        <div className="w-12 h-12 rounded-2xl bg-stone-900 text-amber-300 flex items-center justify-center mb-4">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-bold text-stone-900 mb-1">Accès propriétaire exclusif</h2>
        <p className="text-xs text-stone-500 mb-5">
          Connectez-vous avec votre email propriétaire et votre mot de passe personnel pour accéder à l’espace admin.
        </p>
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              Email propriétaire
            </label>
            <input
              type="email"
              required
              autoFocus
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError('');
              }}
              placeholder="votre@email.com"
              className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              Mot de passe personnel
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError('');
              }}
              placeholder="••••••••"
              className="w-full px-3.5 py-2.5 text-sm border border-stone-200 rounded-xl focus:outline-none focus:border-amber-600"
            />
          </div>
          {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-stone-900 hover:bg-amber-700 disabled:bg-stone-400 text-white text-sm font-semibold transition flex items-center justify-center gap-2"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>Déverrouiller</span>
          </button>
        </form>
      </div>
    </div>
  );
}
