/**
 * Effectue une opération LPUSH sécurisée avec logique de retry pour une file Redis.
 * En cas d'échec après tous les essais, met à jour le job dans la base SQL si un pool est fourni.
 *
 * @param {string} queue - Nom de la file Redis.
 * @param {string|number} jobId - Identifiant du job à ajouter.
 * @param {number} [retries=5] - Nombre maximal de tentatives.
 * @param {number} [delay=100] - Délai initial entre les tentatives (en ms).
 * @param {object} [pool=null] - Pool de base de données pour le fallback (optionnel).
 * @returns {Promise<boolean>} - Résout à true si l'opération réussit.
 * @throws {Error} - Relance la dernière erreur rencontrée si tous les essais échouent.
 */

const { redis } = require('./queue');

async function safeLPush(queue, jobId, retries = 5, delay = 100, pool = null) {
    let lastErr;
    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            // Tente d'ajouter le job à la file Redis
            await redis.lpush(queue, jobId);
            return true;
        } catch (err) {
            lastErr = err;
            if (attempt === retries) break;
            // Affiche un avertissement et attend avant de réessayer (backoff exponentiel)
            console.warn(
                `Échec du LPUSH Redis (tentative ${attempt}/${retries}), nouvel essai dans ${delay}ms`
            );
            await new Promise(res => setTimeout(res, delay));
            delay *= 2;
        }
    }

    // Fallback : met à jour le job dans la base SQL si un pool est fourni
    if (pool) {
        await pool.query(
            `UPDATE jobs SET retry_at = NOW() + interval '10 seconds', updated_at = NOW() WHERE id = $1`,
            [jobId]
        );
    }

    // Relance la dernière erreur si toutes les tentatives ont échoué
    throw lastErr;
}

module.exports = { safeLPush };
