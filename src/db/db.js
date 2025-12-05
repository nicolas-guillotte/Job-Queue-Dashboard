// db.js
// Configuration professionnelle d'une connexion PostgreSQL via un pool.
// Ce module exporte une instance Pool configurée à partir des variables d'environnement.

// Importation du module Pool de la bibliothèque 'pg'
const { Pool } = require('pg');

// Création d'une nouvelle instance de pool avec les paramètres issus des variables d'environnement
const pool = new Pool({
    user: process.env.PGUSER,           // Nom d'utilisateur de la base de données
    host: process.env.PGHOST,           // Hôte de la base de données
    database: process.env.PGDATABASE,   // Nom de la base de données
    password: process.env.PGPASSWORD,   // Mot de passe de la base de données
    port: process.env.PGPORT ? parseInt(process.env.PGPORT, 10) : 5432 // Port (défaut : 5432)
});

// Exportation de l'instance du pool pour une utilisation dans l'ensemble de l'application
module.exports = pool;
