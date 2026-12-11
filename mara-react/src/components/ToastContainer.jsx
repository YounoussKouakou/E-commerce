import React from 'react';
import { useStore } from '../context/StoreContext';

export default function ToastContainer() {
  const { toasts } = useStore();
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 pointer-events-none">
      {toasts.map((t) => {
        const bg =
          t.type === 'error'
            ? 'bg-rose-700'
            : t.type === 'info'
            ? 'bg-stone-900'
            : 'bg-emerald-700';
        return (
          <div
            key={t.id}
            className={`pointer-events-auto ${bg} text-white text-xs sm:text-sm font-medium px-4 py-3 rounded-2xl shadow-lg max-w-xs`}
          >
            {t.message}
          </div>
        );
      })}
    </div>
  );
}
