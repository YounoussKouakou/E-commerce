<<<<<<< HEAD
# Mara Boutique

Plateforme e-commerce multi-vendeurs où chaque vendeur gère son catalogue et son stock directement dans un fichier `README.md` versionné sur Git.

## Documentation

- [Cahier des charges complet](./CAHIER_DES_CHARGES.md)
- [Modèle de `README.md` vendeur](./templates/seller-stock-README.md)

## Configuration Claude Code (`.claude/`)

### Agents (`.claude/agents/`)
- `architect-ecommerce` — Architecture système, modèle de données PostgreSQL et flux multi-vendeurs
- `markdown-sync-engineer` — Parseur/sérialiseur AST `README.md`, webhooks Git et réconciliation bidirectionnelle
- `backend-payments-dev` — Réservations de stock atomiques, commandes multi-vendeurs et Stripe Connect
- `frontend-storefront-dev` — Vitrine acheteur (Next.js) et portail vendeur (éditeur/linter `README.md`)
- `qa-security-auditor` — Tests de concurrence (zéro survente), sécurité Markdown/XSS, webhooks et Stripe

### Skills (`.claude/skills/`)
- `readme-stock-spec` — Spécification canonique du format `README.md` vendeur (frontmatter, tableaux, validation, sérialisation)
- `git-sync-reconciliation` — Protocole de synchronisation bidirectionnelle Git ↔ DB et résolution des conflits par delta
- `stripe-connect-checkout` — Checkout multi-vendeurs, sous-commandes, Stripe Connect, idempotence et remboursements
- `markdown-security-sanitization` — Sanitisation HTML/Markdown, protection SSRF sur les images et sécurité des webhooks
- `seller-readme-validator` — Audit, validation ligne par ligne et génération de fichiers `README.md` vendeurs conformes
=======
# E-commerce
>>>>>>> 5b0f05ef655308661093ee59b481fb2f72d2c4bf
