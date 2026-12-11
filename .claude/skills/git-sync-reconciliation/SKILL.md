---
name: git-sync-reconciliation
description: Protocole complet de synchronisation bidirectionnelle entre le README.md vendeur sur Git et PostgreSQL (webhooks entrants, commits sortants, anti-boucle, batching et réconciliation 3-way par delta sans survente). À utiliser lors de l'implémentation ou du débogage des workers de synchronisation.
---

# Protocole de synchronisation Git ↔ Base de données

Ce skill encadre toute logique de synchronisation entrante (`README.md` -> DB) et sortante (Commande -> `README.md`) afin de garantir **zéro survente**, **zéro boucle infinie** et **zéro écrasement silencieux** des éditions vendeurs.

## 1. Autorité des données

- **Catalogue & métadonnées** (titres, prix, variantes, statuts, descriptions, ajout/suppression de SKU) : autorité = **`README.md`**.
- **Stock disponible à la vente** (`stockAvailable - stockReserved`) : autorité temps réel = **PostgreSQL**.
- **Réconciliation** : PostgreSQL et `README.md` convergent par application de **deltas** à partir du dernier SHA synchronisé (`shop.lastSyncedSha`).

## 2. Flux Entrant (`git push` -> PostgreSQL)

### Étapes obligatoires
1. **Authentification webhook :** Vérifier `X-Hub-Signature-256` en temps constant (`crypto.timingSafeEqual`) sur le corps brut. Rejeter toute requête invalide avec `401`.
2. **Idempotence & filtre de branche :**
   - Vérifier `X-GitHub-Delivery` (ignorer si déjà traité).
   - Vérifier que `ref === refs/heads/${shop.defaultBranch}` et que `shop.readmePath` figure dans les fichiers modifiés (`added` / `modified`).
3. **Protection anti-boucle (CRITIQUE) :**
   - Si le `head_commit.id` existe déjà dans `SyncLog` avec `direction = 'OUTBOUND'`, **ignorer immédiatement**.
   - Vérification secondaire : ignorer si l'auteur est l'identité du bot GitHub App **et** que le message contient `[mara-sync]`.
4. **Récupération & Validation :**
   - Télécharger le `README.md` au SHA courant (et à `shop.lastSyncedSha` si différent pour le calcul des deltas).
   - Appliquer les règles du skill `readme-stock-spec` et `markdown-security-sanitization`.
   - En cas d'erreur bloquante : **ne pas modifier la table `Product`**, enregistrer un `SyncLog(FAILED)` et publier un GitHub Check Run (`conclusion: failure`) avec annotations ligne par ligne.
5. **Application transactionnelle avec gestion des ventes en cours :**
   - Pour chaque SKU :
     - Si le vendeur a modifié la valeur `stock` entre `baseSha` (`stockBase`) et `headSha` (`stockNew`), calculer `sellerDelta = stockNew - stockBase`.
     - En base, appliquer `product.stockAvailable = product.stockAvailable + sellerDelta` plutôt que d'écraser avec `stockNew` (préserve ainsi les ventes survenues entre `baseSha` et `headSha`).
     - Si `product.stockAvailable < product.stockReserved`, marquer le SKU en alerte `CONFLICT` et notifier le vendeur.
   - Mettre à jour `shop.lastSyncedSha = headSha`, enregistrer `SyncLog(SUCCESS)` et invalider le cache ISR `shop:<slug>`.

## 3. Flux Sortant (Commande payée / Remboursement -> `README.md`)

### Étapes obligatoires
1. **Déclenchement fiable (Outbox / BullMQ) :**
   - Dans la transaction SQL qui confirme la commande et décrémente `stockAvailable`, enregistrer un événement `StockSyncOutbox` (ou job BullMQ dédupliqué par `shopId`).
2. **Fenêtre de batching (optionnelle, 5 à 10 s) :**
   - Agréger les deltas par `(shopId, sku)` survenus dans la fenêtre afin d'émettre un commit propre lors des pics de ventes.
3. **Verrou distribué par boutique :**
   - Acquérir un verrou Redis `lock:git-sync:${shopId}` (TTL 30 s) pour sérialiser les commits sortants d'une même boutique.
4. **Lecture, Patch chirurgical & Commit :**
   - Lire le `README.md` actuel à la tête (`HEAD`) de `defaultBranch` (SHA `currentSha`) + son `blobSha`.
   - Si `currentSha !== shop.lastSyncedSha`, déclencher d'abord la logique de réconciliation par delta (section 2.5) avant de calculer les nouvelles valeurs de stock à écrire.
   - Appliquer le patch chirurgical AST (cf. `readme-stock-spec` §5) uniquement sur les cellules `Stock` modifiées.
   - Émettre le commit via l'API Git (`PUT /repos/{owner}/{repo}/contents/{path}` avec `sha: blobSha`) :
     - Message standard : `chore(stock): commande #MB-2026-0042 (-2 TASSE-GRES-01) [mara-sync]`
     - Ou en batch : `chore(stock): mise a jour stock (3 commandes) [mara-sync]`
     - **Zéro PII acheteur** dans le message ou le diff.
5. **Gestion des conflits HTTP 409 / 422 :**
   - Un code `409 Conflict` signifie qu'un commit vendeur a eu lieu pendant le traitement.
   - Re-tenter automatiquement (jusqu'à 5 tentatives avec backoff exponentiel + jitter) en relisant le nouveau `HEAD` et en recalculant le patch.
   - Après 5 échecs : passer le job en DLQ, enregistrer `SyncLog(CONFLICT)` et ouvrir une alerte sur le tableau de bord vendeur.

## 4. Scénario de référence à toujours tester

> **Cas test « Vendeur réapprovisionne pendant une vente »**
> 1. État initial (`SHA_A`) : `TASSE-GRES-01` a `stock = 10` (Git et DB).
> 2. Client achète `2` unités -> DB passe à `8`, job sortant mis en file.
> 3. Avant exécution du job sortant, le vendeur ajoute `5` pièces dans `README.md` (`10 -> 15`) et pousse `SHA_B`.
> 4. Résultat attendu après réconciliation : `sellerDelta = +5`, `orderDelta = -2` -> DB = **`13`** et commit bot dans `README.md` = **`13`** (jamais `8` ni `15`).
