require('dotenv').config();

/**
 * WORKER PRINCIPAL
 * ----------------
 * Ce fichier exécute les jobs en attente dans Redis, gère les retries, le backoff, l'idempotence et la génération de PDF.
 */

const { popJob, removeProcessing } = require('../queue/queue');
const logger = require('../utils/logger');
const pool = require('../db/db');
const fs = require('fs').promises;
const path = require('path');

/**
 * Exécute une tâche selon son type.
 * - Génère un PDF simulé si le type est 'generate_pdf'
 * - Simule un échec si payload.fail === true
 * - Simule une tâche lente pour les autres types
 * @param {Object} job - Le job à exécuter
 * @returns {Object} Résultat de la tâche
 * @throws {Error} En cas d'échec simulé ou d'erreur d'écriture
 */
async function executeTask(job) {
    // Simule un échec si demandé
    if (job.payload.fail === true) {
        throw new Error("Simulated failure");
    }

    // Génération de PDF simulée
    if (job.type === 'generate_pdf') {
        const filename = path.basename(job.payload.file); // Sécurise le nom du fichier
        const content = job.payload.content || "Contenu par défaut pour PDF";
        const pdfDir = path.join(__dirname, '../../pdfs');
        const pdfPath = path.join(pdfDir, filename);

        // Crée le dossier pdfs si nécessaire
        await fs.mkdir(pdfDir, { recursive: true });

        try {
            // Écrit le fichier PDF simulé
            await fs.writeFile(pdfPath, `PDF simulé pour ${filename}\nContenu: ${content}`);
            logger.info({ evt: 'pdf_generated', pdfPath });
            return { file: filename, path: pdfPath };
        } catch (err) {
            logger.error({ evt: 'pdf_write_error', pdfPath, error: err.message });
            throw err;
        }
    }

    // Pour les autres types, simule une tâche lente
    await new Promise(r => setTimeout(r, 3000));
    return { success: true };
}

/**
 * Boucle principale du worker.
 * Récupère et traite les jobs en continu :
 * - Respecte le kill switch (pause globale)
 * - Gère l'idempotence (ne traite pas deux fois un job terminé)
 * - Met à jour le statut du job en base
 * - Gère les retries et le backoff en cas d'échec
 */
async function workerLoop() {
    while (true) {
        // Vérifie le kill switch (pause globale)
        const killSwitch = await require('../queue/queue').redis.get('queue:killswitch');
        if (killSwitch === 'on') {
            logger.warn({ evt: 'killswitch_active', msg: 'Kill switch activé, worker en pause.' });
            await new Promise(res => setTimeout(res, 5000));
            continue;
        }

        // Récupère le prochain job à traiter (priorité haute > normale > basse)
        const jobId = await popJob();
        if (!jobId) {
            // Rien à traiter, attend 1s
            await new Promise(res => setTimeout(res, 1000));
            continue;
        }

        // Récupère le job en base de données
        const { rows } = await pool.query('SELECT * FROM jobs WHERE id=$1', [jobId]);
        const job = rows[0];
        if (!job) {
            // Si le job n'existe pas, le retire de la file processing
            await removeProcessing(jobId);
            continue;
        }

        // Idempotence : si le job est déjà marqué comme succès, on le retire
        if (job.status === 'success') {
            await removeProcessing(jobId);
            continue;
        }

        // Marque le job comme "processing" dès la prise en charge
        await pool.query(
            `UPDATE jobs SET processing_started_at=NOW(), updated_at=NOW() WHERE id=$1`,
            [job.id]
        );

        const startedAt = new Date();
        logger.info({
            evt: 'task_started',
            jobId: jobId,
            type: job.type,
            retryCount: job.retry_count
        });

        try {
            // Exécute la tâche (PDF, fail, lenteur...)
            const result = await executeTask(job);

            // Marque le job comme succès en base
            await pool.query(
                `UPDATE jobs 
                SET status='success', result=$2, updated_at=NOW()
                WHERE id=$1`,
                [job.id, result]
            );
            await removeProcessing(jobId);
            logger.info({
                evt: 'task_succeeded',
                jobId,
                type: job.type,
                duration_ms: new Date() - startedAt
            });
        } catch (err) {
            // Gestion des retries et du backoff
            const nextRetryCount = job.retry_count + 1;
            if (nextRetryCount >= job.max_retries) {
                // Si le nombre de tentatives est dépassé, marque le job comme failed
                await pool.query(
                    `UPDATE jobs 
                    SET status='failed', updated_at=NOW()
                    WHERE id=$1`,
                    [job.id]
                );
                await removeProcessing(jobId);
                logger.error({
                    evt: 'task_failed_final',
                    jobId,
                    type: job.type,
                    retryCount: nextRetryCount,
                    error: err.message
                });
            } else {
                // Incrémente retry_count et replanifie le job avec un backoff
                await pool.query(
                    `UPDATE jobs 
                    SET status='processing', retry_count=retry_count+1, processing_started_at=NOW(), updated_at=NOW()
                    WHERE id=$1`,
                    [job.id]
                );

                // Calcule le backoff (ici, 10 secondes)
                const backoffSeconds = 10;

                // Replanifie le job en pending avec retry_at
                await pool.query(
                    `UPDATE jobs 
                    SET status='pending', retry_at=NOW() + interval '${backoffSeconds} seconds', updated_at=NOW()
                    WHERE id=$1`,
                    [job.id]
                );

                await removeProcessing(jobId);

                logger.error({
                    evt: 'task_failed',
                    jobId,
                    type: job.type,
                    retryCount: nextRetryCount,
                    error: err.message
                });
            }
        }
    }
}

// Démarre la boucle principale du worker
workerLoop();
