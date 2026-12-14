const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export function resolveAssetUrl(url) {
  if (!url) return '/images/logo-mara.jpg';
  if (url.startsWith('/uploads/') && API_BASE) {
    return `${API_BASE}${url}`;
  }
  return url;
}

export class ApiError extends Error {
  constructor(status, payload) {
    super(payload?.message || `Erreur HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = payload?.error || 'API_ERROR';
    this.diagnostics = payload?.diagnostics || [];
    this.details = payload || {};
  }
}

async function request(path, { method = 'GET', body, token, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (body !== undefined) {
    reqHeaders['Content-Type'] = 'application/json';
  }
  if (token) {
    reqHeaders.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = { message: text };
    }
  }

  if (!res.ok) {
    throw new ApiError(res.status, json);
  }
  return json;
}

export const api = {
  // Public storefront
  getShops: () => request('/api/shops'),
  getShopBySlug: (slug) => request(`/api/shops/${encodeURIComponent(slug)}`),
  getProducts: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/products${suffix}`);
  },
  validateReadme: (markdown) =>
    request('/api/readme/validate', { method: 'POST', body: { markdown } }),

  // Auth
  register: (payload) => request('/api/auth/register', { method: 'POST', body: payload }),
  login: (payload) => request('/api/auth/login', { method: 'POST', body: payload }),
  adminLogin: (payload) => request('/api/auth/admin-login', { method: 'POST', body: payload }),
  logout: (token) => request('/api/auth/logout', { method: 'POST', token }),
  changePassword: (token, currentCode, newCode) =>
    request('/api/auth/change-password', {
      method: 'POST',
      token,
      body: { currentCode, newCode },
    }),
  me: (token) => request('/api/auth/me', { token }),

  // Seller shops & README.md sync
  getSellerShops: (token) => request('/api/seller/shops', { token }),
  createShop: (token, payload) => request('/api/shops', { method: 'POST', token, body: payload }),
  createProduct: (token, slug, payload) =>
    request(`/api/shops/${encodeURIComponent(slug)}/products`, {
      method: 'POST',
      token,
      body: payload,
    }),
  updateProduct: (token, slug, productId, payload) =>
    request(
      `/api/shops/${encodeURIComponent(slug)}/products/${encodeURIComponent(productId)}`,
      { method: 'PATCH', token, body: payload }
    ),
  deleteProduct: (token, slug, productId) =>
    request(
      `/api/shops/${encodeURIComponent(slug)}/products/${encodeURIComponent(productId)}`,
      { method: 'DELETE', token }
    ),
  getShopReadme: (token, slug) =>
    request(`/api/shops/${encodeURIComponent(slug)}/readme`, { token }),
  updateShopReadme: (token, slug, payload) =>
    request(`/api/shops/${encodeURIComponent(slug)}/readme`, {
      method: 'PUT',
      token,
      body: payload,
    }),
  syncShop: (token, slug) =>
    request(`/api/shops/${encodeURIComponent(slug)}/sync`, { method: 'POST', token }),
  getSyncLogs: (token, slug) =>
    request(`/api/shops/${encodeURIComponent(slug)}/sync-logs`, { token }),

  // Seller orders
  getShopOrders: (token, slug) =>
    request(`/api/shops/${encodeURIComponent(slug)}/orders`, { token }),
  updateSubOrder: (token, slug, subOrderId, payload) =>
    request(
      `/api/shops/${encodeURIComponent(slug)}/orders/${encodeURIComponent(subOrderId)}`,
      { method: 'PATCH', token, body: payload }
    ),
  refundSubOrder: (token, slug, subOrderId, restock = true) =>
    request(
      `/api/shops/${encodeURIComponent(slug)}/orders/${encodeURIComponent(subOrderId)}/refund`,
      { method: 'POST', token, body: { restock } }
    ),
  deleteSubOrder: (token, slug, subOrderId, restock = true) =>
    request(
      `/api/shops/${encodeURIComponent(slug)}/orders/${encodeURIComponent(subOrderId)}?restock=${restock ? 'true' : 'false'}`,
      { method: 'DELETE', token }
    ),

  // Buyer reservations & checkout
  reserveCart: (payload) => request('/api/reservations', { method: 'POST', body: payload }),
  releaseReservation: (cartSessionId) =>
    request(`/api/reservations/${encodeURIComponent(cartSessionId)}`, { method: 'DELETE' }),
  checkout: (payload, { token, idempotencyKey } = {}) =>
    request('/api/checkout', {
      method: 'POST',
      token,
      body: payload,
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
    }),
  getOrder: (orderNumber) => request(`/api/orders/${encodeURIComponent(orderNumber)}`),
};
