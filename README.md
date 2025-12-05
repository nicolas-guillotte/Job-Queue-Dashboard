# 💻 Job Queue System

Système complet de gestion de file de tâches avec API REST, worker, scheduler, gestion des priorités, retries, backoff, idempotence, logging, monitoring temps réel, Redis, PostgreSQL, génération de PDF et tests de charge.

---

## 📁 Arborescence du projet

```
jobqueue/
├── src/
│   ├── api/           # Routes et contrôleurs Express
│   ├── workers/       # Worker(s) et scheduler
│   ├── queue/         # Logique de file (Redis, priorité, redisWrapper)
│   ├── db/            # Connexion et migrations
│   ├── utils/         # Fonctions utilitaires (logger, helpers)
│   └── index.js       # Point d’entrée principal (API)
├── public/
│   ├── dashboard.html # Template du dashboard
│   ├── dashboard.js   # JS du dashboard
│   ├── dashboard.css  # CSS du dashboard
│   └── assets/        # Images, screenshots, GIFs
├── logs/
│   └── app.log
├── pdfs/
│   └── *.pdf
├── migrations/
│   └── create_jobs_table.sql
├── .env.example
├── .gitignore
├── LICENSE
├── package.json
├── README.md
```

- **Dashboard** : `public/dashboard.html`
- **Entrée serveur** : `src/index.js` (`node src/index.js`)
- **Modules** : organisés par fonction dans `src/`

---

## 🚀 Mise en route rapide

### 1️⃣ Préparer l’environnement

```bash
# Lancer PostgreSQL
sudo service postgresql start

# Vérifier Redis
redis-cli ping   # doit répondre PONG

# Installer les dépendances Node.js
npm install
```

### 2️⃣ Lancer les services

Ouvre 4 terminaux :

- **Redis** : `redis-server`
- **API** : `node src/index.js`
- **Worker** : `node src/workers/worker.js`
- **Scheduler** : `node src/workers/scheduler.js`

### 3️⃣ Tester le système

Créer une tâche PDF :

```bash
curl -X POST http://localhost:3000/jobs \
    -H "Content-Type: application/json" \
    -d '{"type":"generate_pdf","payload":{"file":"test.pdf","content":"Hello PDF"}}'
```

Vérifier l’état d’une tâche :

```bash
curl http://localhost:3000/jobs/<job_id>
```

Lister les PDFs générés :

```bash
ls -lh pdfs/
```

---

## 🖥️ Dashboard interactif

Accès : [http://localhost:3000/dashboard](http://localhost:3000/dashboard)

Fonctionnalités :

- Visualisation en temps réel des métriques (backlog, débit, files de priorité, jobs en cours)
- Logs live (serveur + worker) façon terminal VSCode
- Kill switch interactif (activation/désactivation)
- Simulations et tests (batch jobs, jobs lents, jobs en échec, reset)
- Bouton pour copier la commande de stress test API (autocannon)
- Mode sombre/clair persistant
- Layout responsive, grid pour les simulations
- Actualisation automatique

---

## ⚡ Gestion de priorité des jobs

- Trois files Redis : `queue:jobs:high`, `queue:jobs:normal`, `queue:jobs:low`
- Champ `priority` lors de la création d’un job (`high`, `normal`, `low`)
- Le worker consomme d’abord la file haute, puis normale, puis basse
- Le scheduler repousse les jobs dans la file correspondant à leur priorité

Exemple :

```bash
curl -X POST http://localhost:3000/jobs \
    -H "Content-Type: application/json" \
    -d '{"type":"generate_pdf","payload":{"file":"urgent.pdf"},"priority":"high"}'
```

---

## 🛑 Kill Switch (Arrêt d’urgence)

Pour suspendre temporairement le traitement des jobs :

- **Activer** : `redis-cli set queue:killswitch on`
- **Désactiver** : `redis-cli del queue:killswitch`

Effet : les workers et le scheduler se mettent en pause tant que le kill switch est activé, puis reprennent automatiquement dès désactivation. Un log d’état est généré à chaque pause.

---

## 🔥 Tests de charge & stress (autocannon)

Installer autocannon :

```bash
npm install -g autocannon
```

### Charge standard (1000 jobs, priorité normale)

```bash
autocannon -c 50 -a 1000 -m POST \
    -H "Content-Type: application/json" \
    -b '{"type":"generate_pdf","payload":{"file":"stress.pdf"}, "priority":"normal"}' \
    http://localhost:3000/jobs
```

### Charge haute priorité

```bash
autocannon -c 50 -a 1000 -m POST \
    -H "Content-Type: application/json" \
    -b '{"type":"generate_pdf","payload":{"file":"urgent.pdf"}, "priority":"high"}' \
    http://localhost:3000/jobs
```

### Charge basse priorité

```bash
autocannon -c 50 -a 1000 -m POST \
    -H "Content-Type: application/json" \
    -b '{"type":"generate_pdf","payload":{"file":"slow.pdf"}, "priority":"low"}' \
    http://localhost:3000/jobs
```

> Pour tester plusieurs priorités en parallèle, lance plusieurs commandes autocannon avec des payloads différents.

Analyse : latence, saturation API, débit, stabilité worker, gestion des priorités.

---

## 🛠️ Scénarios avancés

- **Simulation échec job** : payload.fail = true
- **Simulation lenteur worker** : `await new Promise(r => setTimeout(r, 3000))`
- **Simulation panne Redis** : stop/start Redis pendant le stress test
- **Simulation multi-workers** : plusieurs terminaux avec `node worker.js`
- **Stress test API** : voir section précédente

---

## 📊 Monitoring / Logs

- Dashboard web interactif : [http://localhost:3000/dashboard](http://localhost:3000/dashboard)
- Logs live (serveur + worker) affichés dans le dashboard
- Contrôle de l’état des jobs dans PostgreSQL (`status`, `retry_count`, `retry_at`)
- Observation de Redis pour la queue active (`QUEUE`, `PROCESSING`)
- Monitoring temps réel Redis :

```bash
redis-cli monitor
```

---

## ✅ Résumé des capacités testables

| Test              | Comportement attendu              |
| ----------------- | --------------------------------- |
| Charge élevée     | API non bloquante, Redis absorbe  |
| Worker crash      | Scheduler récupère les jobs       |
| Worker lent       | Queue grossit naturellement       |
| Redis down        | API continue, reprise automatique |
| Jobs qui échouent | retry + backoff                   |
| Idempotence       | aucune duplication                |
| Multi‑workers     | distribution parfaite             |

---

## 📝 Mini section CV

Développement backend & dashboard – Job Queue & Worker System

- Conception d’une API Node.js capable de gérer des tâches lourdes en file d’attente
- Implémentation d’un worker séparé avec retries, backoff exponentiel et idempotence
- Utilisation de PostgreSQL pour la persistance, Redis pour la queue
- Gestion des échecs, crash et montée en charge simulée via stress tests (autocannon)
- Logging structuré multi-process, monitoring live des jobs et workers
- Création d’un dashboard web interactif : métriques temps réel, logs live, kill switch, simulations, UX moderne (mode sombre/clair, grid, copier commande stress test)

---
