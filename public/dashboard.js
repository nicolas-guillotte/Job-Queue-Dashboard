// dashboard.js
// Logique frontend du tableau de bord de la file de jobs.
// Gère l'interactivité UI, l'actualisation des métriques, l'affichage des logs, le killswitch et les simulations.

document.addEventListener('DOMContentLoaded', () => {
    // --- Mode clair/sombre persistant ---
    function appliquerMode() {
        const mode = localStorage.getItem('dashboardMode');
        document.body.classList.toggle('light', mode === 'light');
    }

    function basculerMode() {
        const estClair = document.body.classList.toggle('light');
        localStorage.setItem('dashboardMode', estClair ? 'light' : 'dark');
    }

    appliquerMode();
    const boutonMode = document.getElementById('toggle-mode');
    if (boutonMode) boutonMode.addEventListener('click', basculerMode);

    // --- Actualisation des métriques du dashboard ---
    async function actualiserMetriques() {
        try {
            const resp = await fetch('/dashboard/metrics');
            if (!resp.ok) throw new Error('Échec de récupération des métriques');
            const data = await resp.json();
            document.getElementById('high-count').textContent = data.high;
            document.getElementById('normal-count').textContent = data.normal;
            document.getElementById('low-count').textContent = data.low;
            document.getElementById('processing-count').textContent = data.processing;
            document.getElementById('backlog').textContent = data.backlog;
            document.getElementById('debit').textContent = data.debit;
        } catch (err) {
            console.error('Erreur lors de l’actualisation des métriques :', err);
        }
    }

    // --- Copier la commande de stress test (autocannon) ---
    const commandeAutocannon = `autocannon -c 50 -a 1000 -m POST \
  -H "Content-Type: application/json" \
  -b '{"type":"generate_pdf","payload":{"file":"stress.pdf"}, "priority":"normal"}' \
  http://localhost:3000/jobs`;

    const boutonCopie = document.getElementById('copy-autocannon');
    if (boutonCopie) {
        boutonCopie.addEventListener('click', () => {
            navigator.clipboard.writeText(commandeAutocannon).then(() => {
                boutonCopie.textContent = 'Commande copiée !';
                setTimeout(() => {
                    boutonCopie.textContent = 'Copier commande stress test API';
                }, 2000);
            }).catch(err => {
                console.error('Erreur lors de la copie dans le presse-papiers :', err);
            });
        });
    }

    // --- Killswitch interactif ---
    async function actualiserKillswitch() {
        try {
            const resp = await fetch('/killswitch');
            if (!resp.ok) throw new Error('Échec de récupération du killswitch');
            const data = await resp.json();
            const indicateur = document.getElementById('killswitch-indicator');
            if (indicateur) {
                indicateur.textContent = data.active ? 'ACTIVÉ' : 'DÉSACTIVÉ';
                indicateur.style.color = data.active ? '#ff5370' : '#50fa7b';
            }
        } catch (err) {
            console.error('Erreur lors de l’actualisation du killswitch :', err);
        }
    }

    const boutonKillswitch = document.getElementById('toggle-killswitch');
    if (boutonKillswitch) {
        boutonKillswitch.addEventListener('click', async () => {
            try {
                await fetch('/killswitch', { method: 'POST' });
                actualiserKillswitch();
            } catch (err) {
                console.error('Erreur lors du basculement du killswitch :', err);
            }
        });
    }

    // --- Affichage des logs en direct (style terminal) ---
    async function actualiserLogs() {
        try {
            const resp = await fetch('/logs');
            if (!resp.ok) throw new Error('Échec de récupération des logs');
            const data = await resp.json();
            const logsDiv = document.getElementById('logs');
            if (logsDiv) {
                logsDiv.innerHTML = '';
                data.forEach(ligne => {
                    const div = document.createElement('div');
                    div.className = 'log-line';
                    div.textContent = ligne;
                    logsDiv.appendChild(div);
                });
                logsDiv.scrollTop = logsDiv.scrollHeight;
            }
        } catch (err) {
            console.error('Erreur lors de l’actualisation des logs :', err);
        }
    }

    // --- Simulations & tests (batch, fail, slow, reset) ---
    document.querySelectorAll('.simulate-btn').forEach(bouton => {
        bouton.addEventListener('click', () => {
            fetch('/simulate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: bouton.dataset.type })
            }).then(() => {
                actualiserMetriques();
                actualiserLogs();
            }).catch(err => {
                console.error('Erreur lors de la simulation :', err);
            });
        });
    });

    // --- Rafraîchissement automatique (toutes les 2s) ---
    setInterval(actualiserMetriques, 2000);
    setInterval(actualiserKillswitch, 2000);
    setInterval(actualiserLogs, 2000);

    // --- Chargement initial ---
    actualiserMetriques();
    actualiserKillswitch();
    actualiserLogs();
});