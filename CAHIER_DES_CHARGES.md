# Cahier des Charges — Mara Boutique

> **Plateforme e-commerce multi-vendeurs où chaque vendeur pilote son catalogue et son stock directement depuis un fichier `README.md` versionné sur Git.**

- **Nom du projet :** Mara Boutique
- **Version du document :** 1.0
- **Date :** Décembre 2026
- **Statut :** Spécification de référence

---

## 1. Contexte, vision et objectifs

### 1.1 Problématique
Les créateurs indépendants, artisans, éditeurs, boutiques minimalistes et vendeurs techniques trouvent souvent les back-offices e-commerce classiques (Shopify, PrestaShop, WooCommerce) lourds, coûteux ou rigides pour une gestion quotidienne simple du catalogue et des stocks.

### 1.2 Proposition de valeur
**Mara Boutique** propose une approche **Markdown-as-Inventory / GitOps e-commerce** :
- Chaque vendeur décrit sa boutique, ses produits, ses prix, ses variantes et ses quantités en stock dans un simple fichier **`README.md`** (hébergé sur un dépôt GitHub/GitLab ou édité depuis l'interface Markdown intégrée qui commit sur Git).
- Chaque `git push` met automatiquement à jour la vitrine en ligne en quelques secondes après validation syntaxique et métier.
- Chaque commande payée sur la plateforme décrémente de manière atomique le stock en base de données, puis répercute la mise à jour dans le `README.md` du vendeur via un commit automatisé, sans altérer sa mise en forme ni ses commentaires.

### 1.3 Objectifs clés
1. **Simplicité radicale côté vendeur :** zéro formulaire back-office complexe pour créer ou mettre à jour un produit — éditer un `README.md` suffit.
2. **Traçabilité native :** l'historique Git fait office de journal d'audit complet des mouvements de stock et modifications de prix.
3. **Fiabilité transactionnelle (zéro survente) :** la base de données relationnelle garantit l'atomicité des réservations et paiements, avec réconciliation bidirectionnelle vers le `README.md`.
4. **Expérience acheteur moderne :** vitrine rapide, recherche multi-vendeurs, panier unifié et paiement sécurisé.

---

## 2. Acteurs et personas

| Acteur | Rôle | Besoins principaux |
| --- | --- | --- |
| **Acheteur (Client)** | Visiteur ou utilisateur inscrit achetant sur la plateforme | Parcourir les boutiques/produits, vérifier la disponibilité réelle, payer en une fois un panier multi-vendeurs, suivre ses commandes |
| **Vendeur (Marchand)** | Créateur / commerçant gérant son stock dans `README.md` | Connecter son dépôt Git, disposer d'un modèle `README.md` clair, recevoir des retours immédiats en cas d'erreur de syntaxe, voir son stock se mettre à jour après chaque vente, recevoir ses paiements |
| **Administrateur Plateforme** | Opérateur de Mara Boutique | Modérer les boutiques/produits, configurer les commissions, superviser la santé des webhooks/syncs, gérer les litiges |
| **Bot de Synchronisation (Système)** | Service automatisé (GitHub App / Bot GitLab) | Lire les commits entrants, valider le `README.md`, publier les diagnostics (Commit Status / Issue / PR comment), commiter les décréments de stock |

---

## 3. Spécification du fichier `README.md` vendeur

Le fichier `README.md` constitue la **source de vérité déclarative du catalogue** et le **registre synchronisé du stock**.

### 3.1 Structure attendue
1. **Frontmatter YAML (en-tête obligatoire)** : métadonnées de la boutique (`shop_id`, `name`, `slug`, `currency`, `shipping`, `contact`, `schema_version`).
2. **Présentation libre (Markdown standard)** : description affichée sur la page vitrine du vendeur (sanitisée contre le XSS).
3. **Section Catalogue (`## Catalogue` ou `## Stock`)** : un ou plusieurs tableaux Markdown normalisés (groupables par catégorie via des sous-titres `### Catégorie`) listant les produits et leurs variantes.
4. **Section Options / Fiches détaillées (optionnelle)** : blocs `#### <SKU>` permettant d'enrichir un produit (description longue, galerie d'images, attributs personnalisés).

### 3.2 Colonnes du tableau de stock

| Colonne | Obligatoire | Format / Règles | Exemple |
| --- | --- | --- | --- |
| `SKU` | Oui | Alphanumérique + `-` / `_`, unique par boutique | `TASSE-GRES-01` |
| `Produit` | Oui | Texte (3 à 120 caractères) | `Tasse en grès émaillé` |
| `Variante` | Non | Texte libre (`-` si unique) | `Bleu nuit / 250ml` |
| `Prix` | Oui | Nombre décimal `>= 0` (devise du frontmatter) | `24.50` |
| `Stock` | Oui | Entier `>= 0` | `12` |
| `Statut` | Non | `actif`, `brouillon`, `archive` (défaut : `actif`) | `actif` |
| `Image` | Non | URL HTTPS ou chemin relatif dans le dépôt (`./images/...`) | `./images/tasse.jpg` |

### 3.3 Règles de validation et résilience
- **Validation stricte non-destructive :** si un commit contient une erreur bloquante (SKU dupliqué, prix négatif, YAML invalide), la version précédente valide reste en ligne et le vendeur reçoit un rapport précis (ligne, colonne, code d'erreur, suggestion de correction) via GitHub Check / email / tableau de bord.
- **Préservation du formatage :** lorsque Mara Boutique met à jour le stock après une vente, le sérialiseur ne modifie **que** la cellule `Stock` (et éventuellement la colonne d'alignement) sur la ligne du SKU concerné, en préservant les commentaires, l'ordre des produits et la mise en page du vendeur.

---

## 4. Exigences fonctionnelles

### 4.1 Parcours Vendeur & Synchronisation Git
- **F-V01 — Connexion Git :** Authentification OAuth + installation d'une GitHub App (V1) puis GitLab (V2) sur un dépôt choisi (public ou privé).
- **F-V02 — Initialisation guidée :** Génération automatique d'un `README.md` modèle valide (via PR initiale ou commit sur branche dédiée) + validation en direct.
- **F-V03 — Éditeur Markdown Web (optionnel / fallback) :** Éditeur intégré avec prévisualisation boutique et linter temps réel ; enregistrer crée un commit signé sur le dépôt du vendeur.
- **F-V04 — Synchronisation entrante (`README.md` -> Plateforme) :**
  - Déclenchement par webhook `push` (branche par défaut configurable, ex. `main`).
  - Ignorer les commits générés par le bot Mara Boutique (prévention des boucles infinies via marqueur `[mara-sync]` + vérification auteur/SHA).
  - Parsing AST Markdown, résolution des images relatives du dépôt (hébergement/CDN miroir), calcul du diff, mise à jour en base de données.
- **F-V05 — Synchronisation sortante (Commande -> `README.md`) :**
  - Après confirmation de paiement (ou annulation/remboursement avec remise en stock), un job asynchrone met à jour le stock dans le `README.md`.
  - Message de commit structuré : `chore(stock): commande #MB-2026-0042 (-2 TASSE-GRES-01) [mara-sync]`.
  - **Regroupement (batching) optionnel** sur une fenêtre courte (ex. 5–15 s) pour limiter le bruit de commits lors des pics de trafic.
- **F-V06 — Gestion des conflits de stock :**
  - Si le vendeur modifie manuellement le stock pendant qu'une commande est traitée, le moteur applique une réconciliation par **delta** sur la base commune (3-way merge) plutôt qu'un écrasement aveugle.
  - En cas de stock résultant négatif ou de conflit irrésoluble, création automatique d'une alerte vendeur (Issue GitHub + notification dashboard) et gel temporaire du SKU concerné.
- **F-V07 — Tableau de bord Vendeur :** Journal des synchronisations (succès/erreurs/diffs), liste des commandes à expédier, saisie des numéros de suivi, configuration Stripe Connect.

### 4.2 Parcours Acheteur (Vitrine E-commerce)
- **F-A01 — Découverte et recherche :** Page d'accueil, listing par boutique vendeur, recherche plein texte, filtres (catégorie, prix, disponibilité en stock, vendeur).
- **F-A02 — Page Boutique & Fiche Produit :** Rendu de la présentation issue du `README.md`, sélection des variantes, affichage en temps réel de la disponibilité (`En stock`, `Plus que X exemplaires`, `Rupture`).
- **F-A03 — Panier multi-vendeurs :** Ajout d'articles issus de plusieurs boutiques, regroupement visuel par vendeur avec calcul des frais de port par boutique.
- **F-A04 — Réservation temporaire de stock :** Au démarrage du checkout, réservation atomique en base de données pour un TTL configurable (15 minutes par défaut) afin d'empêcher la survente.
- **F-A05 — Paiement sécurisé (Checkout) :** Paiement unique côté client via **Stripe Connect**, répartition automatique des montants par vendeur (sous-commandes) avec prélèvement de la commission plateforme.
- **F-A06 — Suivi de commande :** Espace client (ou lien magique invité), confirmations email, statut détaillé par sous-commande (`En attente`, `Payée`, `En préparation`, `Expédiée`, `Livrée`, `Annulée`, `Remboursée`).

### 4.3 Administration & Modération
- **F-ADM01 — Gestion des boutiques :** Validation, suspension ou mise en pause d'un vendeur (bloque les achats sans supprimer son dépôt).
- **F-ADM02 — Configuration commissions :** Taux de commission global et éventuelles dérogations par vendeur.
- **F-ADM03 — Observabilité des syncs :** File de tâches (queues), rejeu manuel d'un webhook ou d'un commit sortant en échec, détection d'anomalies.

---

## 5. Architecture technique recommandée

### 5.1 Vue d'ensemble
```mermaid
flowchart LR
    Seller[Vendeur] -->|git push README.md| Git[GitHub / GitLab]
    Git -->|Webhook HMAC| Ingest[Worker Sync Entrant]
    Ingest -->|Parse AST + Validate| DB[(PostgreSQL)]
    Ingest -->|Status Check / Erreurs| Git

    Buyer[Acheteur] -->|Navigation & Checkout| Web[App Next.js / Storefront]
    Web -->|Réservation Atomique| DB
    Web -->|Paiement Split| Stripe[Stripe Connect]
    Stripe -->|Webhook payment_succeeded| OrderSvc[Service Commandes]
    OrderSvc -->|Décrément Stock + Sub-orders| DB
    OrderSvc -->|Enqueue Job| Queue[(Redis / BullMQ)]
    Queue --> Outbound[Worker Sync Sortant]
    Outbound -->|3-way Merge + Commit Bot| Git
```

### 5.2 Stack technique cible
- **Frontend & BFF :** Next.js (App Router, TypeScript), Tailwind CSS, rendu SSR/ISR avec invalidation ciblée à chaque sync `README.md`.
- **Backend / API :** API TypeScript (Next.js Route Handlers ou service dédié Fastify/NestJS) + Workers asynchrones (**BullMQ** sur Redis).
- **Base de données :** PostgreSQL (avec Prisma ou Drizzle ORM) — transactions `SERIALIZABLE` ou verrous pessimistes (`SELECT ... FOR UPDATE`) sur les lignes de stock.
- **Moteur Markdown :** Écosystème `unified` / `remark` (`remark-parse`, `remark-gfm`, `remark-frontmatter`, `unist-util-visit`) + `zod` pour la validation du schéma + éditeur chirurgical basé sur les positions AST (`position.start` / `position.end`) pour préserver le formatage.
- **Intégration Git :** GitHub App (`@octokit/app`, `@octokit/rest`) avec vérification HMAC-SHA256 des webhooks ; adaptateur abstrait `GitProvider` pour accueillir GitLab.
- **Paiements :** Stripe Connect (Express/Standard accounts, Separate Charges & Transfers ou Destination Charges selon panier mono/multi-vendeurs).
- **Stockage médias :** Object Storage compatible S3 (Cloudflare R2 / AWS S3) + proxy/CDN pour mettre en cache les images référencées dans les dépôts vendeurs.

### 5.3 Modèle de données principal (Entités clés)
- **`User`** : `id`, `email`, `role` (`BUYER`, `SELLER`, `ADMIN`), `createdAt`.
- **`Shop`** : `id`, `ownerId`, `slug`, `name`, `currency`, `shippingConfigJson`, `gitProvider`, `repoFullName`, `defaultBranch`, `readmePath`, `lastSyncedSha`, `syncStatus`, `stripeAccountId`, `status`.
- **`Product`** : `id`, `shopId`, `sku`, `title`, `variant`, `category`, `priceCents`, `stockAvailable`, `stockReserved`, `status`, `imageUrl`, `descriptionMarkdown`, `sourceLine`, `updatedAt`.
- **`StockReservation`** : `id`, `productId`, `cartSessionId`, `quantity`, `expiresAt`, `status` (`ACTIVE`, `CONVERTED`, `RELEASED`).
- **`Order`** : `id`, `orderNumber`, `buyerId`, `buyerEmail`, `totalCents`, `currency`, `stripePaymentIntentId`, `status`, `shippingAddressJson`.
- **`SubOrder`** : `id`, `orderId`, `shopId`, `subtotalCents`, `shippingCents`, `platformFeeCents`, `stripeTransferId`, `fulfillmentStatus`, `trackingNumber`.
- **`SubOrderItem`** : `id`, `subOrderId`, `productId`, `skuSnapshot`, `titleSnapshot`, `unitPriceCents`, `quantity`.
- **`SyncLog`** : `id`, `shopId`, `direction` (`INBOUND`, `OUTBOUND`), `commitSha`, `status` (`SUCCESS`, `WARNING`, `FAILED`, `CONFLICT`), `diagnosticsJson`, `createdAt`.

---

## 6. Exigences non fonctionnelles

### 6.1 Sécurité
- **Sanitisation Markdown :** Tout contenu issu du `README.md` est converti en HTML sûr via liste blanche stricte (`rehype-sanitize`), bloquant `<script>`, `<iframe>`, gestionnaires `on*` et protocoles `javascript:` / `data:`.
- **Protection SSRF & Médias :** Validation stricte des URLs d'images (HTTPS uniquement, blocage des IP privées/loopback, limite de taille de fichier, vérification du type MIME réel).
- **Authentification des webhooks :** Vérification obligatoire des signatures HMAC (GitHub `X-Hub-Signature-256`, Stripe `Stripe-Signature`) + protection contre les rejeux (idempotency keys / delivery IDs).
- **Limites anti-DoS :** Taille maximale du `README.md` (ex. 512 Ko), nombre maximal de SKUs par boutique (ex. 2 000 en V1), timeout strict du parser.
- **Conformité RGPD :** Chiffrement des données en transit (TLS 1.3) et au repos, droit à l'effacement, aucune donnée personnelle d'acheteur ne doit **jamais** être écrite dans le `README.md` ni dans les messages de commit Git !

### 6.2 Performance & Disponibilité
- **Délai de synchronisation entrante :** < 5 secondes (P95) entre `git push` et mise à jour visible sur la vitrine.
- **Délai de synchronisation sortante :** < 15 secondes (P95) entre confirmation Stripe et commit dans le `README.md`.
- **Temps de réponse vitrine :** TTFB < 300 ms sur les pages catalogue/produit (cache ISR invalidé par tag `shop:<slug>`).
- **Résilience :** Politique de retry exponentiel avec Dead Letter Queue (DLQ) pour les appels API Git et Stripe.

### 6.3 Accessibilité & SEO
- Conformité **WCAG 2.1 AA** sur tout le parcours acheteur.
- Balises OpenGraph, JSON-LD `Product` / `Offer` (prix, disponibilité) générées dynamiquement pour le référencement naturel.

---

## 7. Règles critiques de cohérence Stock / Git

1. **Aucune donnée personnelle dans Git :** Les commits sortants ne mentionnent que le numéro de commande anonymisé, les SKUs et les deltas de quantité.
2. **Source de vérité par responsabilité :**
   - Le `README.md` fait autorité pour les **métadonnées catalogue** (titres, prix, descriptions, ajouts/suppressions de SKUs, réapprovisionnements manuels).
   - PostgreSQL fait autorité à l'instant T pour le **stock vendable** (`stock_available - stock_reserved`).
3. **Calcul par delta lors des commits concurrents :**
   - Si le dépôt était au SHA `A` avec `stock = 10`, que le vendeur pousse le SHA `B` avec `stock = 15` (+5 réapprovisionnement) pendant qu'une commande vend 2 unités, le moteur détecte le delta vendeur (`+5`), applique le delta commande (`-2`), obtient `13` en base et commite `13` sur le `README.md`.
4. **Protection anti-boucle :** Tout commit émis par le bot est tracé par son SHA dans `SyncLog` et ignoré lors de la réception du webhook `push` correspondant.
5. **Idempotence totale :** Rejouer un webhook GitHub ou Stripe ne doit jamais dupliquer une commande ni décrémenter deux fois le stock.

---

## 8. Roadmap et jalons de livraison

### Phase 1 — MVP (6 à 8 semaines)
- Spécification v1 du `README.md` + parser/validateur AST + sérialiseur chirurgical.
- Connexion GitHub App (webhook entrant + commit sortant simple avec gestion de concurrence de base).
- Vitrine publique (liste des boutiques, fiches produits, recherche simple).
- Panier, réservation de stock (TTL 15 min) et paiement Stripe Connect.
- Tableau de bord vendeur minimal (statut de sync, commandes à expédier).

### Phase 2 — Fiabilisation & Expérience Vendeur (4 semaines)
- Réconciliation 3-way par delta et résolution guidée des conflits.
- Éditeur `README.md` intégré avec linter temps réel et prévisualisation.
- Gestion des remboursements avec option de remise en stock automatique dans `README.md`.
- Miroir/CDN des images relatives du dépôt Git + notifications email enrichies.

### Phase 3 — Scalabilité & Écosystème (4 semaines+)
- Support GitLab + webhooks génériques.
- CLI vendeur (`mara-cli lint`, `mara-cli init`, `mara-cli preview`).
- Codes promo (déclarables dans le `README.md` ou dashboard), multi-devises, analytics vendeurs.

---

## 9. Critères d'acceptation & KPIs de succès

### Critères d'acceptation techniques
- [ ] Un vendeur connecte un dépôt GitHub contenant un `README.md` valide et voit sa boutique publiée en moins de 10 secondes.
- [ ] Un `README.md` invalide n'altère pas la boutique en ligne et retourne des erreurs localisées (ligne/colonne).
- [ ] Deux acheteurs tentant d'acheter simultanément le dernier exemplaire d'un SKU n'entraînent **jamais** de survente (test de concurrence automatisé).
- [ ] Un paiement confirmé met à jour uniquement la valeur de stock dans `README.md` sans casser le formatage existant ni exposer de PII.
- [ ] Une modification vendeur simultanée à une commande est réconciliée proprement sans perte de stock.

### KPIs produit
- Temps médian de mise en ligne d'une nouvelle boutique (onboarding -> 1er produit publié) : **< 5 minutes**.
- Taux de synchronisations réussies sans intervention manuelle : **> 99,5 %**.
- Taux de survente (overselling) : **0 %**.
