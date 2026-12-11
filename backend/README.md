# Mara Boutique — Backend API & Moteur `README.md`

Backend TypeScript (Fastify + Prisma + AST `remark` + Stripe Connect + GitHub Sync), **sans aucune donnée mockée**.

## Fonctionnalités implémentées

- **Moteur `README.md` vendeur** (`src/markdown/`) :
  - Parseur AST GFM + YAML Frontmatter (`unified`, `remark-parse`, `remark-gfm`, `remark-frontmatter`, `zod`).
  - Sanitisation HTML anti-XSS (`rehype-sanitize` strict) et validation anti-SSRF des images.
  - Sérialiseur chirurgical (`applySurgicalStockUpdates`) modifiant uniquement la cellule `Stock` sans toucher au formatage ni aux commentaires vendeurs.
- **Synchronisation bidirectionnelle Git ↔ Base de données** (`src/services/sync-service.ts`, `src/services/git-provider.ts`) :
  - Supporte les sources `LOCAL_FILE` (fichier `README.md` local atomique) et `GITHUB` (API GitHub REST Contents réelle).
  - Réconciliation **3-way par delta** lorsque le vendeur édite le stock en parallèle d'une commande.
  - Protection anti-boucle (`[mara-sync]` + vérification SHA dans `SyncLog`) et commits sans aucune PII acheteur.
- **Commandes, anti-survente & paiements** (`src/services/order-service.ts`) :
  - Réservations temporaires de stock (TTL 15 min) + purge automatique des réservations expirées.
  - Découpage multi-vendeurs (`Order` -> `N × SubOrder`), calcul en unités mineures entières.
  - Support `STRIPE` (Stripe Connect PaymentIntents + Transfers + webhook vérifié idempotent), `MOBILE_MONEY` et `COD`.
  - Remboursement par sous-commande avec remise en stock automatique dans le `README.md`.
- **Authentification sécurisée** (`src/lib/auth.ts`) :
  - Hashage `crypto.scryptSync` + sel aléatoire + `timingSafeEqual` + jetons JWT HS256.

## Démarrage rapide

```bash
cd backend
npm install
npx prisma generate
npx prisma db push
npm run dev
```

Le serveur écoute par défaut sur `http://localhost:4000` (healthcheck : `GET /health`).

## Passer sur PostgreSQL en production

Dans `prisma/schema.prisma`, changer `provider = "sqlite"` en `provider = "postgresql"`, renseigner `DATABASE_URL` dans `.env`, puis exécuter `npx prisma migrate deploy`.

## Endpoints principaux

| Méthode | Route | Rôle |
| --- | --- | --- |
| `GET` | `/health` | Vérification serveur + base de données |
| `POST` | `/api/auth/register`, `/api/auth/login`, `/api/auth/me` | Authentification vendeur / acheteur |
| `POST` | `/api/readme/validate` | Linter temps réel d'un `README.md` (sans écriture DB) |
| `GET` | `/api/shops`, `/api/shops/:slug`, `/api/products` | Vitrine publique & recherche multi-vendeurs |
| `POST` | `/api/shops` | Connecter un `README.md` (`LOCAL_FILE` ou `GITHUB`) et synchroniser |
| `POST` | `/api/shops/:slug/sync` | Synchronisation entrante manuelle depuis la source |
| `PUT` | `/api/shops/:slug/readme` | Éditeur Web `README.md` (validation -> écriture source -> sync DB) |
| `GET` | `/api/shops/:slug/sync-logs` | Journal des synchronisations & diagnostics |
| `GET` / `PATCH` | `/api/shops/:slug/orders` | Suivi et mise à jour des sous-commandes vendeur |
| `POST` | `/api/shops/:slug/orders/:subOrderId/refund` | Remboursement avec remise en stock optionnelle |
| `POST` / `DELETE` | `/api/reservations` | Réservation / libération de stock (TTL 15 min) |
| `POST` | `/api/checkout` | Création de commande multi-vendeurs |
| `GET` | `/api/orders/:orderNumber` | Suivi de commande |
| `POST` | `/api/webhooks/github` | Webhook GitHub `push` vérifié par HMAC-SHA256 |
| `POST` | `/api/webhooks/stripe` | Webhook Stripe vérifié et idempotent |

## Tests automatisés

```bash
npm run typecheck
npm run build
npm test
```
