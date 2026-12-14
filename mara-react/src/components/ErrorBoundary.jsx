import React from 'react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    // Keep UI graceful on unexpected runtime errors
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-stone-50 p-6">
          <div className="bg-white border border-stone-200 rounded-3xl max-w-md w-full p-8 text-center shadow-sm">
            <h1 className="text-xl font-bold text-stone-900 mb-2">
              Une erreur inattendue est survenue
            </h1>
            <p className="text-sm text-stone-600 mb-6">
              Actualisez la page pour reprendre vos achats sur la boutique MARA.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-6 py-3 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold transition"
            >
              Recharger la page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
