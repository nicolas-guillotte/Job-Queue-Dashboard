/**
 * Utilitaire de journalisation partagé avec Winston
 *
 * Fournit une journalisation structurée à la fois sur la console et dans un fichier de log partagé (logs/app.log).
 * S'assure que le répertoire de logs existe avant d'écrire les journaux.
 *
 * Utilisation :
 *   const logger = require('./utils/logger');
 *   logger.info('Votre message de log');
 */

const { createLogger, format, transports } = require('winston');
const path = require('path');
const fs = require('fs');

// Définition du répertoire de logs relatif à ce fichier
const logDir = path.join(__dirname, 'logs');

// Création du répertoire de logs s'il n'existe pas déjà
if (!fs.existsSync(logDir)) {
    fs.mkdirSync(logDir, { recursive: true });
}

// Configuration du logger Winston
const logger = createLogger({
    level: 'info', // Niveau de log par défaut
    format: format.combine(
        format.timestamp(), // Ajoute un timestamp à chaque entrée
        format.json()       // Format JSON pour une meilleure structuration
    ),
    transports: [
        new transports.Console(), // Affichage des logs dans la console
        new transports.File({ filename: path.join(logDir, 'app.log') }) // Sauvegarde dans un fichier
    ]
});

module.exports = logger;
