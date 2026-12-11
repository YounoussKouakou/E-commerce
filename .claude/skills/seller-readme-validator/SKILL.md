---
name: seller-readme-validator
description: Workflow pour auditer, valider ligne par ligne ou générer un fichier README.md vendeur conforme au schéma Mara Boutique, avec diagnostics précis (codes d'erreur, lignes) et propositions de correction automatique. À utiliser quand on crée, vérifie ou corrige un README.md de boutique.
---

# Validation & Génération de `README.md` Vendeur

Ce skill fournit la procédure standard pour vérifier un `README.md` vendeur ou en générer un nouveau prêt pour Mara Boutique.

## 1. Procédure d'audit d'un `README.md` existant

Lorsque tu audites un fichier `README.md` vendeur, exécute systématiquement les vérifications suivantes dans l'ordre en t'appuyant sur `.claude/skills/readme-stock-spec/SKILL.md` et `.claude/skills/markdown-security-sanitization/SKILL.md` :

1. **Taille et encodage :** Vérifier UTF-8 et taille <= 512 Ko (`ERR_FILE_TOO_LARGE`).
2. **Frontmatter YAML :**
   - Présent en ligne 1 (`---` ... `---`).
   - Vérifier `schema_version === 1`, `shop_id`, `name`, `slug`, `currency`, `contact`, `shipping.flat_rate`, `shipping.countries`.
3. **Section Catalogue :**
   - Présence d'un titre `## Catalogue` ou `## Stock`.
   - Au moins un tableau GFM avec les colonnes obligatoires (`SKU`, `Produit`, `Prix`, `Stock`).
4. **Validation ligne par ligne des produits :**
   - Unicité globale des `SKU` (après normalisation majuscule) et conformité au pattern `^[A-Z0-9][A-Z0-9_-]{1,47}$`.
   - `Prix` >= 0 avec au maximum 2 décimales.
   - `Stock` entier >= 0.
   - `Statut` dans `{actif, brouillon, archive}` (signaler `WARN_UNKNOWN_STATUS` sinon).
   - `Image` : soit `https://...`, soit chemin relatif `./...` sans `..`.
5. **Cohérence des fiches détaillées :**
   - Chaque `#### <SKU>` sous `## Fiches détaillées` correspond à un SKU présent dans un tableau (sinon `WARN_ORPHAN_DETAIL_SECTION`).
6. **Contrôle sécurité :**
   - Signaler toute balise HTML dangereuse (`<script>`, `<iframe>`, `on*=`, liens `javascript:`) présente dans la présentation ou les fiches.

## 2. Format de rapport de validation

Restitue toujours un rapport structuré exploitable par un vendeur :

```markdown
### Résultat de validation : VALIDE | INVALIDE
- **Boutique :** <name> (`<slug>`) — Devise : <currency>
- **Produits détectés :** <total> (<actifs> actifs, <brouillons> brouillons, <ruptures> en rupture)
- **Erreurs bloquantes :** <count>
- **Avertissements :** <count>

#### Diagnostics
| Ligne | Sévérité | Code | Message | Correction suggérée |
| ---: | --- | --- | --- | --- |
| 18 | ERREUR | `ERR_DUPLICATE_SKU` | SKU `TASSE-01` déjà défini ligne 14 | Renommer en `TASSE-02` |
```

## 3. Génération d'un nouveau `README.md` vendeur

Pour initialiser le `README.md` d'un nouveau vendeur :
1. Partir du modèle de référence `templates/seller-stock-README.md`.
2. Personnaliser le frontmatter (`shop_id`, `name`, `slug`, `currency`, `contact`, `shipping`).
3. Structurer le catalogue par catégories `###` cohérentes avec son métier, avec des SKUs lisibles (`CATEGORIE-NOM-01`), des prix à 2 décimales et des statuts explicites.
4. Re-valider immédiatement le fichier généré avec la procédure §1 avant de le livrer.
