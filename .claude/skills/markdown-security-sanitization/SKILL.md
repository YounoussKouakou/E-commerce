---
name: markdown-security-sanitization
description: Checklist et patterns de sécurité pour ingérer et afficher des fichiers README.md vendeurs non fiables (sanitisation XSS, protection SSRF sur les images, limites anti-DoS/ReDoS et validation des webhooks Git). À utiliser sur tout code manipulant du Markdown, des médias vendeurs ou des webhooks.
---

# Sécurité Markdown, Médias & Webhooks — Mara Boutique

Tout fichier `README.md` poussé par un vendeur doit être traité comme une **entrée utilisateur non fiable (untrusted input)**. Ce skill définit les défenses obligatoires.

## 1. Prévention XSS sur le rendu Markdown

- **Pipeline obligatoire :** `remark-parse` -> `remark-gfm` -> `remark-rehype` (**sans** `allowDangerousHtml: true`) -> `rehype-sanitize` (schéma strict dérivé de `defaultSchema`) -> `rehype-stringify` (ou rendu React via `react-markdown` sans `rehype-raw`).
- **Balises interdites :** `<script>`, `<iframe>`, `<object>`, `<embed>`, `<style>`, `<form>`, `<input>`, `<svg>` brut.
- **Attributs interdits :** tout `on*` (`onclick`, `onerror`, `onload`), `style` inline, `srcdoc`.
- **Protocoles autorisés sur les liens (`href`) :** uniquement `https:`, `mailto:`. Bloquer `javascript:`, `vbscript:`, `data:`.
- **Attributs forcés sur les liens externes :** `rel="noopener noreferrer nofollow"` et `target="_blank"`.
- **Champs texte brut (frontmatter, titre produit, variante) :** jamais rendus en HTML — échappés comme texte brut par React/templates.

## 2. Sécurité des images & Protection SSRF

Les vendeurs peuvent référencer des images de deux façons :
1. **Chemin relatif dans le dépôt (`./images/tasse.jpg`) :**
   - Normaliser le chemin et vérifier qu'il ne contient aucun segment `..`, caractère nul (`\0`) ou chemin absolu (`/`).
   - Récupérer le blob via l'API Git authentifiée du dépôt du vendeur (pas par concaténation d'URL arbitraire).
2. **URL externe (`https://...`) :**
   - Autoriser exclusivement le schéma `https:` (rejeter `http:`, `file:`, `ftp:`, `data:`).
   - Avant tout téléchargement serveur (miroir CDN), résoudre le DNS et **bloquer toute IP privée, loopback, link-local ou réservée** :
     - IPv4 : `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16` (métadonnées cloud !), `0.0.0.0/8`.
     - IPv6 : `::1`, `fc00::/7`, `fe80::/10`.
   - Désactiver le suivi automatique de redirections non vérifiées (re-vérifier l'IP cible à chaque saut, max 2 redirections).
   - **Validation du contenu binaire :** limiter la taille (ex. 5 Mo max), timeout strict (5 s), vérifier les magic bytes (`JPEG`, `PNG`, `WebP`, `AVIF`) — **refuser `SVG`** en V1 (vecteur XSS courant) et ré-encoder/supprimer les métadonnées EXIF avant stockage sur R2/S3.

## 3. Protection anti-DoS & ReDoS

- Taille maximale du `README.md` : **512 Ko** (vérifier `Content-Length` / taille blob avant parsing).
- Nombre maximal de SKUs par boutique : **2 000** en V1.
- Timeout d'exécution du parseur par fichier : **2 000 ms** (dans un worker isolé).
- Éviter toute regex à backtracking catastrophique sur le Markdown brut ; utiliser l'AST `remark`.
- Rate limiting sur les webhooks entrants par `shopId` (ex. 30 syncs/minute max, fusion des pushes rafales sur le dernier SHA).

## 4. Confidentialité & Webhooks

- Vérification systématique des signatures HMAC avec `crypto.timingSafeEqual` (longueurs vérifiées au préalable).
- **Zéro fuite de PII :** un test automatisé doit vérifier que les messages de commit générés par le bot ne contiennent jamais d'email, d'adresse postale ni de nom client.
- Tokens d'installation GitHub App : courte durée de vie (1h), jamais stockés en clair en base de données ; secrets chiffrés (KMS / AES-256-GCM).
