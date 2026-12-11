---
name: stripe-connect-checkout
description: Guide d'implémentation du checkout multi-vendeurs, des réservations de stock atomiques, de Stripe Connect (split payouts & commissions), de l'idempotence des webhooks et des remboursements avec remise en stock pour Mara Boutique.
---

# Checkout Multi-Vendeurs & Stripe Connect — Mara Boutique

Ce skill définit les patterns transactionnels à appliquer pour le panier, les réservations de stock et les paiements multi-vendeurs via Stripe Connect.

## 1. Modèle financier (Separate Charges & Transfers)

Parce qu'un panier peut contenir des articles provenant de **plusieurs vendeurs** :
- Le client effectue **un seul paiement** sur le compte plateforme Mara Boutique (`PaymentIntent`).
- La commande globale (`Order`) est découpée en `N` sous-commandes (`SubOrder`), une par `Shop`.
- Chaque `SubOrder` calcule :
  - `subtotalCents` = somme de `unitPriceCents * quantity` (prix lus depuis PostgreSQL, **jamais** depuis le client).
  - `shippingCents` = `0` si `free_over` défini et `subtotalCents >= freeOverCents`, sinon `flatRateCents` du vendeur.
  - `platformFeeCents` = `Math.round(subtotalCents * commissionRate)` (règle d'arrondi explicite et constante).
  - `sellerPayoutCents` = `(subtotalCents + shippingCents) - platformFeeCents`.
- À la confirmation (`payment_intent.succeeded`), la plateforme exécute un `stripe.transfers.create` vers chaque `shop.stripeAccountId` avec `source_transaction: chargeId` et `transfer_group: order.orderNumber`.

## 2. Réservation atomique de stock (Anti-survente)

Avant de créer un `PaymentIntent` :
1. Ouvrir une transaction PostgreSQL.
2. Trier les `productId` du panier par ordre lexicographique croissant (élimine tout risque de deadlock).
3. Verrouiller les lignes produits : `SELECT * FROM products WHERE id IN (...) ORDER BY id FOR UPDATE`.
4. Purger/libérer les réservations expirées (`expiresAt < NOW()`) de ces produits si nécessaire.
5. Vérifier pour chaque article :
   - `product.status === 'ACTIVE'` et `shop.status === 'ACTIVE'` et `shop.stripeChargesEnabled === true`.
   - `(product.stockAvailable - product.stockReserved) >= requestedQty`.
6. Si un article est insuffisant : rollback immédiat et retourner un code `409 INSUFFICIENT_STOCK` avec les quantités réellement disponibles.
7. Sinon : incrémenter `product.stockReserved += requestedQty` et insérer `StockReservation(status='ACTIVE', expiresAt = NOW() + 15 min)`.
8. Créer le `PaymentIntent` Stripe avec `idempotencyKey: checkout:${cartSessionId}:${attemptId}` et `metadata: { orderId, orderNumber }`.

## 3. Traitement idempotent des Webhooks Stripe

### Événements obligatoires
- **`payment_intent.succeeded`** :
  1. Vérifier la signature via `stripe.webhooks.constructEvent(rawBody, sig, webhookSecret)`.
  2. Insérer `event.id` dans une table `ProcessedStripeEvent` (contrainte `UNIQUE`). Si déjà présent -> retourner `200 OK` immédiatement.
  3. Dans une transaction SQL :
     - Passer `Order.status = 'PAID'` et chaque `SubOrder.status = 'PAID'`.
     - Pour chaque `StockReservation` liée : passer `status = 'CONVERTED'`, décrémenter `stockReserved -= qty` et `stockAvailable -= qty`.
     - Insérer les entrées `StockSyncOutbox` pour déclencher la mise à jour du `README.md` de chaque vendeur.
  4. Créer les `Transfer` Stripe par `SubOrder` avec clé d'idempotence `transfer:${subOrder.id}` et sauvegarder `stripeTransferId`.
- **`payment_intent.payment_failed` / `payment_intent.canceled`** :
  - Libérer immédiatement les `StockReservation` (`status = 'RELEASED'`, `stockReserved -= qty`) et passer `Order.status = 'CANCELLED'`.
- **`charge.refunded`** :
  - Mettre à jour `SubOrder` en `REFUNDED` (ou remboursement partiel) et, si l'option `restock = true` a été choisie par le vendeur/admin, incrémenter `stockAvailable += qty` et enfiler un job sortant positif vers `README.md`.

## 4. Checklist de sécurité paiement
- [ ] Tous les calculs financiers utilisent des **entiers en centimes**.
- [ ] Les devises des boutiques dans un même panier sont vérifiées (en V1, restreindre un checkout à une devise unique ou convertir explicitement).
- [ ] Le TTL des réservations est nettoyé par un cron/worker toutes les minutes.
- [ ] Les clés secrètes Stripe et secrets webhook proviennent exclusivement des variables d'environnement serveur.
