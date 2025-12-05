require('dotenv').config();

/**
 * Scheduler principal
 * -------------------
 * Ce module gère :
 *   - La replanification des jobs "processing" bloqués ou en retry.
 *   - Le monitoring du système.
 */

const { redis, QUEUE_HIGH, QUEUE_NORMAL, QUEUE_LOW, PROCESSING } = require('../queue/queue');
const logger = require('../utils/logger');
const pool = require('../db/db');

// Durée max avant qu'un job "processing" soit considéré comme bloqué (en secondes)
const VISIBILITY_TIMEOUT = 5; // À ajuster en production

/**
 * Replanifie les jobs "processing" qui n'ont pas été terminés dans le délai imparti.
 * - Si le nombre de retries est dépassé, le job est marqué "failed".
 * - Sinon, il est remis en "pending" et replacé dans la file correspondant à sa priorité.
 */
async function requeueBlockedJobs() {
    const { rows } = await pool.query(
        `SELECT id, retry_count, max_retries, priority FROM jobs
         WHERE status='processing' AND processing_started_at < NOW() - interval '${VISIBILITY_TIMEOUT} seconds'`
    );

    if (rows.length > 0) {
        logger.info({ evt: 'requeue_check', count: rows.length, type: 'blocked_jobs' });
    }

    for (const job of rows) {
        if (job.retry_count >= job.max_retries) {
            // Marque le job comme échoué
            await pool.query(
                'UPDATE jobs SET status=$1, updated_at=NOW() WHERE id=$2',
                ['failed', job.id]
            );
            await redis.lrem(PROCESSING, 1, job.id);
        } else {
            // Remet le job en attente et le replace dans la file de priorité
            await pool.query(
                'UPDATE jobs SET status=$1, retry_at=NOW(), updated_at=NOW() WHERE id=$2',
                ['pending', job.id]
            );
            await redis.lrem(PROCESSING, 1, job.id);

            let queueName = QUEUE_NORMAL;
            if (job.priority === 'high') queueName = QUEUE_HIGH;
            if (job.priority === 'low') queueName = QUEUE_LOW;

            await redis.lpush(queueName, job.id);

            logger.info({
                evt: 'job_requeued',
                jobId: job.id,
                reason: 'blocked or retry_ready',
                priority: job.priority
            });
        }
    }
}

/**
 * Replace dans la file les jobs "pending" dont le retry_at est passé.
 */
async function pushReadyRetries() {
    const { rows } = await pool.query(
        `SELECT id, priority FROM jobs WHERE status='pending' AND retry_at <= NOW()`
    );

    if (rows.length > 0) {
        logger.info({ evt: 'requeue_check', count: rows.length, type: 'ready_retries' });
    }

    for (const job of rows) {
        let queueName = QUEUE_NORMAL;
        if (job.priority === 'high') queueName = QUEUE_HIGH;
        if (job.priority === 'low') queueName = QUEUE_LOW;

        await redis.lpush(queueName, job.id);
        await pool.query('UPDATE jobs SET retry_at=NULL WHERE id=$1', [job.id]);

        logger.info({
            evt: 'job_requeued',
            jobId: job.id,
            reason: 'blocked or retry_ready',
            priority: job.priority
        });
    }
}

/**
 * Boucle principale du scheduler :
 * - Vérifie le kill switch Redis.
 * - Requeue les jobs bloqués.
 * - Repousse les jobs en retry.
 */
setInterval(async () => {
    try {
        const killSwitch = await redis.get('queue:killswitch');
        if (killSwitch === 'on') {
            logger.warn({ evt: 'killswitch_active', msg: 'Kill switch activé, scheduler en pause.' });
            return;
        }
        await requeueBlockedJobs();
        await pushReadyRetries();
    } catch (err) {
        logger.error({ evt: 'scheduler_error', error: err });
    }
}, 1000);

/**
 * Heartbeat du scheduler toutes les 10 minutes (pour monitoring).
 */
setInterval(() => {
    logger.info({ evt: 'scheduler_heartbeat', timestamp: new Date().toISOString() });
}, 10 * 60 * 1000);
