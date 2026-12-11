# MARA — Vitrine E-Commerce (React + Vite + Tailwind CSS)

Interface frontend de la boutique **MARA**, connectée au backend Fastify/Prisma (`../backend`) et synchronisée avec le stock déclaré dans `../shops/mara-store/README.md`.

## Démarrage rapide

```bash
npm install
npm run dev
```

Puis ouvrez http://localhost:5173 (le proxy `/api` pointe automatiquement vers `http://localhost:4000`).

## Accès à l'espace administrateur

- Faites **5 clics rapides sur le logo MARA** en haut à gauche (ou ouvrez `#admin`).
- Connectez-vous avec l'email propriétaire autorisé dans `ADMIN_OWNER_EMAIL` (`backend/.env`) et votre mot de passe personnel.

## Build de production

```bash
npm run build
```
