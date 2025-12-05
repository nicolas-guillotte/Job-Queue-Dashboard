require('dotenv').config();

// ======================= IMPORTS & INITIALISATION =======================

// Express pour l'API HTTP
const express = require('express');
// uuid pour générer des identifiants uniques de job
const { v4: uuidv4 } = require('uuid');
// Constantes des files Redis (priorités)
const { QUEUE_HIGH, QUEUE_NORMAL, QUEUE_LOW } = require('./queue/queue');
// safeLPush : push résilient dans Redis avec fallback DB
const { safeLPush } = require('./queue/redisWrapper');
// Logger partagé (Winston)
const logger = require('./utils/logger');
// Pool PostgreSQL
const pool = require('./db/db');
const fs = require('fs');

// Création de l'app Express
const app = express();
app.use(express.json());
// Sert les fichiers statiques du dashboard depuis public/
app.use(express.static(__dirname + '/../public'));

// Variables pour le calcul du débit et le buffer de logs
let lastBacklog = 0;
let lastTime = Date.now();
let lastDebits = [];
let logsBuffer = [];

// ======================= INTERCEPTION DES LOGS =======================
// Intercepte les logs pour le dashboard (buffer local, utilisé avant la lecture du fichier partagé)
const origLoggerInfo = logger.info;
logger.info = function(msg) {
    if (logsBuffer.length > 100) logsBuffer.shift();
    logsBuffer.push(`[INFO] ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
    origLoggerInfo.apply(logger, arguments);
};
const origLoggerError = logger.error;
logger.error = function(msg) {
    if (logsBuffer.length > 100) logsBuffer.shift();
    logsBuffer.push(`[ERROR] ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
    origLoggerError.apply(logger, arguments);
};
const origLoggerWarn = logger.warn;
logger.warn = function(msg) {
    if (logsBuffer.length > 100) logsBuffer.shift();
    logsBuffer.push(`[WARN] ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
    origLoggerWarn.apply(logger, arguments);
};

// ======================= ENDPOINT : CRÉATION DE JOB =======================
/**
 * Crée une tâche (job) via POST /jobs
 * Enregistre le job en base, puis le push dans la file Redis selon la priorité
 */
app.post('/jobs', async (req, res) => {
    try {
        const { type, payload, max_retries, priority } = req.body;
        // Vérification des paramètres obligatoires
        if (!type || !payload) return res.status(400).json({ error: 'type & payload required' });

        // Priorité par défaut : normal
        const prio = (priority === 'high' || priority === 'low') ? priority : 'normal';

        // Génère un ID unique pour le job
        const id = uuidv4();

        // Enregistre le job en base de données
        await pool.query(
            `INSERT INTO jobs(id, type, payload, max_retries, priority) VALUES($1,$2,$3,$4,$5)`,
            [id, type, payload, max_retries || 3, prio]
        );

        // Sélectionne la file Redis selon la priorité
        let queueName = QUEUE_NORMAL;
        if (prio === 'high') queueName = QUEUE_HIGH;
        if (prio === 'low') queueName = QUEUE_LOW;

        try {
            // Push dans Redis (résilient, fallback DB si Redis down)
            await safeLPush(queueName, id, 5, 100, pool);
        } catch (err) {
            logger.error({ evt: 'redis_enqueue_failed', jobId: id, error: err.message });
            // Le fallback DB a déjà été fait dans safeLPush
            return res.status(202).json({ job_id: id, warning: 'Job enregistré mais non pushé dans Redis, sera replanifié automatiquement.' });
        }

        // Log de création
        logger.info({
            evt: 'task_created',
            jobId: id,
            type,
            priority: prio
        });

        // Retourne l'ID du job créé
        res.json({ job_id: id });
    } catch (err) {
        logger.error({ evt: 'task_creation_failed', error: err.message });
        res.status(500).json({ error: err.message });
    }
});

// ======================= ENDPOINT : ÉTAT D'UN JOB =======================
/**
 * Récupère l'état d'un job via GET /jobs/:id
 */
app.get('/jobs/:id', async (req, res) => {
    try {
        const { id } = req.params;
        // Recherche le job en base
        const { rows } = await pool.query('SELECT * FROM jobs WHERE id=$1', [id]);
        if (!rows.length) return res.status(404).json({ error: 'Job not found' });
        res.json(rows[0]);
    } catch (err) {
        logger.error({ evt: 'job_status_failed', error: err.message });
        res.status(500).json({ error: err.message });
    }
});

// ======================= ENDPOINT : KILL SWITCH =======================
/**
 * Permet d'activer/désactiver le kill switch (pause globale du traitement)
 * GET : état actuel, POST : toggle
 */
app.get('/killswitch', async (req, res) => {
    const { redis } = require('./queue/queue');
    const active = (await redis.get('queue:killswitch')) === 'on';
    res.json({ active });
});
app.post('/killswitch', async (req, res) => {
    const { redis } = require('./queue/queue');
    const active = (await redis.get('queue:killswitch')) === 'on';
    if (active) {
        await redis.del('queue:killswitch');
        logger.info({ evt: 'killswitch_deactivated', msg: 'Kill switch désactivé via dashboard.' });
    } else {
        await redis.set('queue:killswitch', 'on');
        logger.warn({ evt: 'killswitch_activated', msg: 'Kill switch activé via dashboard.' });
    }
    res.json({ success: true });
});

// ======================= ENDPOINT : LOGS =======================
/**
 * Retourne les 30 dernières lignes du fichier de log partagé (serveur + worker)
 */
app.get('/logs', (req, res) => {
    const logPath = require('path').join(__dirname, '../logs', 'app.log');
    fs.readFile(logPath, 'utf8', (err, data) => {
        if (err) return res.json([`Erreur lecture log: ${err.message}`]);
        // Découpe en lignes, prend les 30 dernières
        const lines = data.trim().split('\n');
        res.json(lines.slice(-30));
    });
});

// ======================= DÉMARRAGE DU SERVEUR =======================
app.listen(3000, () => logger.info('API running on http://localhost:3000'));

// ======================= ENDPOINT : DASHBOARD =======================
/**
 * Génère le dashboard HTML avec les métriques live (priorités, backlog, débit)
 */
app.get('/dashboard', async (req, res) => {
    const { redis, QUEUE_HIGH, QUEUE_NORMAL, QUEUE_LOW, PROCESSING } = require('./queue/queue');
    // Récupère les métriques des files Redis
    const [high, normal, low, processing] = await Promise.all([
        redis.llen(QUEUE_HIGH),
        redis.llen(QUEUE_NORMAL),
        redis.llen(QUEUE_LOW),
        redis.llen(PROCESSING)
    ]);
    const backlog = high + normal + low + processing;

    // Calcul du débit (jobs/s)
    const now = Date.now();
    const dt = (now - lastTime) / 1000;
    let debit = 0;
    if (dt > 0.5) {
        debit = Math.max(0, lastBacklog - backlog) / dt;
        lastDebits.push(debit);
        if (lastDebits.length > 10) lastDebits.shift();
        lastBacklog = backlog;
        lastTime = now;
    } else {
        debit = lastDebits.length ? lastDebits[lastDebits.length - 1] : 0;
    }

    // Remplace les variables dans le template HTML
    fs.readFile(__dirname + '/../public/dashboard.html', 'utf8', (err, html) => {
        if (err) return res.status(500).send('Dashboard template not found');
        html = html.replace(/{{high}}/g, high)
                   .replace(/{{normal}}/g, normal)
                   .replace(/{{low}}/g, low)
                   .replace(/{{processing}}/g, processing)
                   .replace(/{{backlog}}/g, backlog)
                   .replace(/{{debit}}/g, debit.toFixed(2));
        res.send(html);
    });
});

// ======================= ENDPOINT : SIMULATIONS & TESTS =======================
/**
 * Permet de lancer des scénarios de test depuis le dashboard (batch, fail, slow, reset)
 */
app.post('/simulate', async (req, res) => {
    const { type } = req.body;
    const { redis, QUEUE_HIGH, QUEUE_NORMAL, QUEUE_LOW, PROCESSING } = require('./queue/queue');
    let result = '';

    if (type === 'batch_high') {
        // Crée 50 jobs haute priorité
        for (let i = 0; i < 50; i++) {
            const id = uuidv4();
            await pool.query(
                `INSERT INTO jobs(id, type, payload, max_retries, priority) VALUES($1,$2,$3,$4,$5)`,
                [id, 'generate_pdf', { file: 'sim_high.pdf' }, 3, 'high']
            );
            await redis.lpush(QUEUE_HIGH, id);
        }
        logger.info('Simulation : 50 jobs high créés');
        result = '50 jobs high créés';
    } else if (type === 'batch_normal') {
        // Crée 50 jobs priorité normale
        for (let i = 0; i < 50; i++) {
            const id = uuidv4();
            await pool.query(
                `INSERT INTO jobs(id, type, payload, max_retries, priority) VALUES($1,$2,$3,$4,$5)`,
                [id, 'generate_pdf', { file: 'sim_normal.pdf' }, 3, 'normal']
            );
            await redis.lpush(QUEUE_NORMAL, id);
        }
        logger.info('Simulation : 50 jobs normal créés');
        result = '50 jobs normal créés';
    } else if (type === 'batch_low') {
        // Crée 50 jobs basse priorité
        for (let i = 0; i < 50; i++) {
            const id = uuidv4();
            await pool.query(
                `INSERT INTO jobs(id, type, payload, max_retries, priority) VALUES($1,$2,$3,$4,$5)`,
                [id, 'generate_pdf', { file: 'sim_low.pdf' }, 3, 'low']
            );
            await redis.lpush(QUEUE_LOW, id);
        }
        logger.info('Simulation : 50 jobs low créés');
        result = '50 jobs low créés';
    } else if (type === 'fail_jobs') {
        // Crée 10 jobs qui échouent (payload.fail = true)
        for (let i = 0; i < 10; i++) {
            const id = uuidv4();
            await pool.query(
                `INSERT INTO jobs(id, type, payload, max_retries, priority) VALUES($1,$2,$3,$4,$5)`,
                [id, 'generate_pdf', { file: 'fail.pdf', fail: true }, 3, 'normal']
            );
            await redis.lpush(QUEUE_NORMAL, id);
        }
        logger.info('Simulation : 10 jobs en échec créés');
        result = '10 jobs en échec créés';
    } else if (type === 'slow_jobs') {
        // Crée 10 jobs lents (content: 'lent')
        for (let i = 0; i < 10; i++) {
            const id = uuidv4();
            await pool.query(
                `INSERT INTO jobs(id, type, payload, max_retries, priority) VALUES($1,$2,$3,$4,$5)`,
                [id, 'generate_pdf', { file: 'slow.pdf', content: 'lent' }, 3, 'normal']
            );
            await redis.lpush(QUEUE_NORMAL, id);
        }
        logger.info('Simulation : 10 jobs lents créés');
        result = '10 jobs lents créés';
    } else if (type === 'reset') {
        // Vide la table jobs et les files Redis
        await pool.query('TRUNCATE TABLE jobs');
        await redis.del(QUEUE_HIGH, QUEUE_NORMAL, QUEUE_LOW, PROCESSING);
        logger.warn('Simulation : reset complet (jobs et queues vidés)');
        result = 'Reset complet effectué';
    } else {
        result = 'Type de simulation inconnu';
    }
    res.json({ result });
});