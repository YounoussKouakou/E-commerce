import React from 'react';
import { useStore } from './context/StoreContext';
import TopBar from './components/TopBar';
import Header from './components/Header';
import Hero from './components/Hero';
import Catalog from './components/Catalog';
import AdminPanel from './components/AdminPanel';
import Footer from './components/Footer';
import CartDrawer from './components/CartDrawer';
import ProductModal from './components/ProductModal';
import CheckoutModal from './components/CheckoutModal';
import AdminLoginModal from './components/AdminLoginModal';
import ToastContainer from './components/ToastContainer';

export default function App() {
  const { view } = useStore();

  return (
    <div className="min-h-screen flex flex-col">
      <TopBar />
      <Header />
      <main className="flex-1">
        {view === 'shop' ? (
          <>
            <Hero />
            <Catalog />
          </>
        ) : (
          <AdminPanel />
        )}
      </main>
      <Footer />
      <CartDrawer />
      <ProductModal />
      <CheckoutModal />
      <AdminLoginModal />
      <ToastContainer />
    </div>
  );
}
