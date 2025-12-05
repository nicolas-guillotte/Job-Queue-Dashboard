-- =====================================================================
-- Migration : Création de la table 'jobs'
-- Description : Définit le schéma de la table de file d'attente des jobs,
--               incluant les champs pour les métadonnées, le suivi du statut,
--               la gestion des tentatives et la priorisation.
-- =====================================================================

CREATE TABLE IF NOT EXISTS jobs (
    id UUID PRIMARY KEY,                                   -- Identifiant unique du job
    type TEXT NOT NULL,                                    -- Type ou catégorie du job
    payload JSONB NOT NULL,                                -- Données spécifiques au job (format JSON)
    status TEXT NOT NULL DEFAULT 'pending',                -- Statut du job (ex : pending, processing, completed, failed)
    retry_count INT NOT NULL DEFAULT 0,                    -- Nombre de tentatives effectuées
    max_retries INT NOT NULL DEFAULT 3,                    -- Nombre maximal de tentatives autorisées
    retry_at TIMESTAMP WITH TIME ZONE,                     -- Prochaine date de tentative (si applicable)
    processing_started_at TIMESTAMP WITH TIME ZONE,        -- Date de début de traitement
    result JSONB,                                          -- Résultat ou sortie du job (format JSON)
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),           -- Date de création du job
    updated_at TIMESTAMP NOT NULL DEFAULT NOW(),           -- Date de dernière mise à jour
    priority TEXT NOT NULL DEFAULT 'normal'                -- Priorité du job (ex : low, normal, high)
);

-- Index pour optimiser les requêtes filtrant par statut et date de prochaine tentative
CREATE INDEX IF NOT EXISTS idx_jobs_status_retry_at ON jobs (status, retry_at);