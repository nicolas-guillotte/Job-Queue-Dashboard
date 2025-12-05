/**
 * Module de gestion de file de jobs avec Redis
 * --------------------------------------------
 * Fournit des files de jobs prioritaires (haute, normale, basse) à l'aide de listes Redis,
 * ainsi que des utilitaires pour ajouter, retirer et surveiller les jobs.
 * 
 * @module queue
 */

const Redis = require('ioredis');

// Initialisation de la connexion Redis (utilise la variable d'environnement REDIS_URL si définie)
const redis = new Redis(process.env.REDIS_URL);

// Noms des files Redis
const QUEUE_HIGH = 'queue:jobs:high';      // Jobs de haute priorité
const QUEUE_NORMAL = 'queue:jobs:normal';  // Jobs de priorité normale
const QUEUE_LOW = 'queue:jobs:low';        // Jobs de basse priorité
const PROCESSING = 'queue:processing';     // Jobs en cours de traitement

/**
 * Ajoute un job dans la file correspondant à sa priorité.
 * @param {string} jobId - Identifiant du job.
 * @param {'high'|'normal'|'low'} [priority='normal'] - Priorité du job.
 * @returns {Promise<void>}
 */
async function pushJob(jobId, priority = 'normal') {
    let queue = QUEUE_NORMAL;
    if (priority === 'high') queue = QUEUE_HIGH;
    if (priority === 'low') queue = QUEUE_LOW;
    await redis.lpush(queue, jobId);
}

/**
 * Retire un job à traiter en respectant l'ordre de priorité (haute > normale > basse).
 * Déplace le job dans la file PROCESSING.
 * @returns {Promise<string|null>} - L'identifiant du job, ou null si aucun job n'est disponible.
 */
async function popJob() {
    const queues = [QUEUE_HIGH, QUEUE_NORMAL, QUEUE_LOW];
    for (const queue of queues) {
        // rpoplpush : déplace atomiquement un job de la file vers PROCESSING
        const jobId = await redis.rpoplpush(queue, PROCESSING);
        if (jobId) return jobId;
    }
    // Si aucun job n'est disponible, attend brièvement avant de retourner
    await new Promise(res => setTimeout(res, 10));
    return null;
}

/**
 * Supprime un job de la file PROCESSING (après traitement ou échec).
 * @param {string} jobId - Identifiant du job.
 * @returns {Promise<number>} - Nombre d'éléments supprimés (0 ou 1).
 */
async function removeProcessing(jobId) {
    return await redis.lrem(PROCESSING, 1, jobId);
}

/**
 * Retourne le nombre total de jobs en attente (toutes priorités confondues).
 * @returns {Promise<number>}
 */
async function queueLength() {
    const [high, normal, low] = await Promise.all([
        redis.llen(QUEUE_HIGH),
        redis.llen(QUEUE_NORMAL),
        redis.llen(QUEUE_LOW)
    ]);
    return high + normal + low;
}

module.exports = {
    redis,
    QUEUE_HIGH,
    QUEUE_NORMAL,
    QUEUE_LOW,
    PROCESSING,
    pushJob,
    popJob,
    removeProcessing,
    queueLength
};
