---
name: readme-stock-spec
description: Spécification canonique du format README.md vendeur de Mara Boutique (frontmatter YAML, tableaux catalogue/stock, fiches détaillées, codes d'erreur de validation et règles de sérialisation chirurgicale). À utiliser pour implémenter le parseur, le validateur, le sérialiseur ou générer des exemples de catalogue.
---

# Spécification du fichier `README.md` vendeur — Mara Boutique (v1)

Ce skill définit le contrat exact entre le fichier `README.md` d'un vendeur et le moteur de parsing/sérialisation de Mara Boutique.

## 1. Anatomie d'un `README.md` valide

Un `README.md` vendeur comporte quatre zones dans cet ordre logique :

1. **Frontmatter YAML (obligatoire)** — délimité par `---` en tout début de fichier.
2. **Présentation de la boutique (optionnelle)** — Markdown libre entre le frontmatter et `## Catalogue` (ou `## Stock`).
3. **Section Catalogue (obligatoire)** — titre H2 `## Catalogue` ou `## Stock` (insensible à la casse). Contient un ou plusieurs tableaux GFM, éventuellement regroupés sous des titres H3 (`### <Catégorie>`).
4. **Fiches détaillées (optionnelles)** — section `## Fiches détaillées` (ou `## Produits`) contenant des sous-sections `#### <SKU>` qui enrichissent les lignes du tableau correspondant.

## 2. Schéma du Frontmatter YAML

```yaml
schema_version: 1              # Obligatoire, entier = 1
shop_id: atelier-mara          # Obligatoire, regex ^[a-z0-9-]{3,50}$
name: Atelier Mara             # Obligatoire, 2..80 caractères
slug: atelier-mara             # Obligatoire, regex ^[a-z0-9-]{3,50}$
currency: EUR                  # Obligatoire, ISO 4217 (EUR, USD, CHF, CAD, GBP)
contact: contact@exemple.com   # Obligatoire, email valide
shipping:                      # Obligatoire
  flat_rate: 6.50              # Obligatoire, décimal >= 0
  free_over: 60.00             # Optionnel, décimal > 0 ou null
  countries: [FR, BE, CH]      # Obligatoire, codes ISO 3166-1 alpha-2 non vides
```

## 3. Règles des tableaux de stock (GFM)

### En-têtes reconnus (insensibles à la casse et aux accents)
| Champ interne | Aliases acceptés | Obligatoire | Validation |
| --- | --- | --- | --- |
| `sku` | `SKU`, `Ref`, `Référence` | Oui | `^[A-Z0-9][A-Z0-9_-]{1,47}$` (normalisé en majuscules), **unique** dans le fichier |
| `title` | `Produit`, `Nom`, `Title` | Oui | 3 à 120 caractères, non vide |
| `variant` | `Variante`, `Option`, `Variant` | Non | Chaîne libre ; `-` ou vide => `null` |
| `price` | `Prix`, `Price` | Oui | Décimal `>= 0`, max 2 décimales (accepte `.` ou `,`, converti en `priceCents` entiers) |
| `stock` | `Stock`, `Qté`, `Quantité`, `Qty` | Oui | Entier `>= 0` (<= 999 999) |
| `status` | `Statut`, `Status` | Non | `actif` \| `brouillon` \| `archive` (défaut : `actif`) |
| `image` | `Image`, `Photo` | Non | URL `https://...` valide ou chemin relatif sécurisé (`./...` sans `..`) |

### Catégories
- Un tableau placé directement sous `## Catalogue` reçoit la catégorie par défaut `"Général"`.
- Un tableau placé sous `### <Nom Catégorie>` hérite de ce nom de catégorie.

## 4. Codes d'erreur normalisés

Utiliser ces codes stables dans les diagnostics (`SyncLog`, GitHub Checks et éditeur Web) :

| Code | Sévérité | Signification |
| --- | --- | --- |
| `ERR_FILE_TOO_LARGE` | Erreur | Fichier > 512 Ko |
| `ERR_FRONTMATTER_MISSING` | Erreur | Frontmatter YAML absent ou mal délimité |
| `ERR_FRONTMATTER_INVALID` | Erreur | Champ YAML manquant ou invalide (préciser le chemin du champ) |
| `ERR_CATALOG_SECTION_MISSING` | Erreur | Aucune section `## Catalogue` ou `## Stock` trouvée |
| `ERR_TABLE_HEADERS_MISSING` | Erreur | Colonne obligatoire (`SKU`, `Produit`, `Prix`, `Stock`) absente |
| `ERR_DUPLICATE_SKU` | Erreur | SKU déjà déclaré à une ligne précédente (indiquer les deux lignes) |
| `ERR_INVALID_SKU` | Erreur | Format SKU non conforme |
| `ERR_INVALID_PRICE` | Erreur | Prix non numérique ou négatif |
| `ERR_INVALID_STOCK` | Erreur | Stock non entier ou négatif |
| `ERR_UNSAFE_IMAGE_URL` | Erreur | Protocole interdit (`javascript:`, `http://`, traversée `../`) |
| `WARN_UNKNOWN_STATUS` | Avertissement | Statut inconnu (fallback sur `brouillon` par sécurité) |
| `WARN_ORPHAN_DETAIL_SECTION` | Avertissement | Bloc `#### <SKU>` sans ligne correspondante dans le tableau |

## 5. Règles de sérialisation chirurgicale (Mise à jour du stock)

Lorsqu'une vente ou un remboursement modifie le stock dans `README.md` :
1. Parser le fichier courant avec `remark-parse` + `remark-gfm` pour obtenir l'AST et les offsets exacts (`node.position.start.offset`, `node.position.end.offset`).
2. Localiser la cellule `tableCell` correspondant à la colonne `Stock` pour chaque SKU modifié.
3. Remplacer **exclusivement** la tranche de caractères correspondant à la valeur numérique à l'intérieur de la cellule, en conservant les espaces internes (padding) si possible.
4. Appliquer les remplacements **du bas vers le haut** (offset décroissant) afin de ne pas décaler les indices des lignes précédentes.
5. **Interdit :** Ne jamais régénérer tout le fichier avec `remark-stringify` (cela réécrirait les puces, l'alignement et les commentaires du vendeur).
