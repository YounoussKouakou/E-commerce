# Guide de déploiement Production — Mara Boutique

Mara Boutique est prêt à être déployé en **mode serveur unique** (`SERVE_FRONTEND_DIST=true` : un seul service sert la vitrine React compilée, l'API `/api/*` et les photos `/uploads/*`), ou en mode séparé.

---

## Option 1 — VPS Linux avec Docker (Recommandé, 5 minutes)

Fonctionne sur tout VPS Ubuntu/Debian (Hetzner, DigitalOcean, Contabo, OVH, etc.) avec disque persistant.

### 1. Cloner le projet sur le serveur
```bash
git clone https://github.com/YounoussKouakou/E-commerce.git mara-boutique
cd mara-boutique
```

### 2. Créer `backend/.env` de production
```bash
cp backend/.env.example backend/.env
```
Renseigner dans `backend/.env` :
- `NODE_ENV=production`
- `CORS_ORIGIN=https://votre-domaine.com`
- `AUTH_SECRET=` généré avec `openssl rand -hex 32` (**obligatoire en prod**)
- `ADMIN_OWNER_EMAIL=younousskouakou@gmail.com`
- `ALLOW_PUBLIC_REGISTRATION=false`
- `SERVE_FRONTEND_DIST=true`
- `TRUST_PROXY=true`

### 3. Lancer le conteneur
```bash
docker compose up -d --build
```

### 4. Initialiser ton compte admin et synchroniser les 9 produits (une seule fois)
```bash
docker compose exec -e ADMIN_INITIAL_PASSWORD="TonMotDePasseFort2026!" mara-boutique node dist/scripts/init-store.js
```

### 5. Activer HTTPS avec Nginx + Certbot
```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/mara-boutique
# Remplacer votre-domaine.com dans le fichier puis :
sudo ln -s /etc/nginx/sites-available/mara-boutique /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d votre-domaine.com -d www.votre-domaine.com
```

### 6. Activer la sauvegarde quotidienne automatique (cron)
```bash
crontab -e
# Ajouter cette ligne (backup chaud SQLite WAL + README.md chaque nuit à 03h00, conserve 14 jours) :
0 3 * * * cd /chemin/vers/mara-boutique && docker compose exec -T mara-boutique node dist/scripts/backup-db.js >> /var/log/mara-backup.log 2>&1
```

---

## Option 2 — VPS Linux sans Docker (Node.js 22 + PM2)

```bash
cd mara-react && npm ci && npm run build
cd ../backend && npm ci && npx prisma generate && npx prisma db push && npm run build
ADMIN_INITIAL_PASSWORD="TonMotDePasseFort2026!" node dist/scripts/init-store.js
pm2 start dist/server.js --name mara-boutique
pm2 save
```

---

## Option 3 — Render / Railway (avec disque persistant monté)

1. Connecter le dépôt GitHub `YounoussKouakou/E-commerce` en choisissant **Dockerfile**.
2. Monter un **Persistent Disk** sur `/app/backend/prisma/data` et `/app/backend/uploads` (ou utiliser PostgreSQL managé en changeant `provider = "postgresql"` dans `backend/prisma/schema.prisma`).
3. Définir les variables d'environnement (`NODE_ENV=production`, `AUTH_SECRET`, `ADMIN_OWNER_EMAIL`, `CORS_ORIGIN`, `SERVE_FRONTEND_DIST=true`, `TRUST_PROXY=true`).
4. Exécuter une fois dans le Shell du service :
   ```bash
   ADMIN_INITIAL_PASSWORD="TonMotDePasseFort2026!" node dist/scripts/init-store.js
   ```
