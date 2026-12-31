import { el } from './ui-helpers.js';

let currentPage = 1;
let currentMode = 'all';

function syncModeTabs() {
    document.querySelectorAll('.lb-mode-tab[data-lb-mode]').forEach((btn) => {
        const active = btn.dataset.lbMode === currentMode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
    });
}

async function loadPage(page, mode = currentMode) {
    currentMode = mode;
    syncModeTabs();

    const body = document.getElementById('lb-body');
    const prevBtn = document.getElementById('prev-btn');
    const nextBtn = document.getElementById('next-btn');
    const pageInfo = document.getElementById('page-info');

    body.replaceChildren(
        el('tr', {}, el('td', { colSpan: 6, className: 'empty-state', textContent: 'Loading rankings…' }))
    );

    try {
        const res = await fetch(`/api/games/leaderboard?mode=${encodeURIComponent(currentMode)}&page=${page}`);
        if (!res.ok) throw new Error('Failed');
        const data = await res.json();

        body.replaceChildren();
        if (!data.profiles?.length) {
            body.appendChild(
                el('tr', {}, el('td', { colSpan: 6, className: 'empty-state', textContent: 'No players ranked yet.' }))
            );
            return;
        }

        for (const p of data.profiles) {
            const rankLabel = p.rank === 1 ? '🥇' : p.rank === 2 ? '🥈' : p.rank === 3 ? '🥉' : String(p.rank);
            body.appendChild(
                el('tr', {},
                    el('td', { className: 'num-col', textContent: rankLabel }),
                    el('td', { className: p.rank <= 3 ? 'top3-name' : '', textContent: p.displayName || p.username }),
                    el('td', { className: 'num-col elo-cell', textContent: p.elo }),
                    el('td', { className: 'num-col stat-wins', textContent: p.wins }),
                    el('td', { className: 'num-col stat-losses', textContent: p.losses }),
                    el('td', { className: 'num-col', textContent: `${p.winRate}%` })
                )
            );
        }

        currentPage = data.page;
        pageInfo.textContent = `Page ${data.page} of ${data.totalPages}`;
        prevBtn.disabled = data.page <= 1;
        nextBtn.disabled = data.page >= data.totalPages;
    } catch {
        body.replaceChildren(
            el('tr', {}, el('td', { colSpan: 6, className: 'empty-state', textContent: 'Could not load rankings right now.' }))
        );
    }
}

document.querySelectorAll('.lb-mode-tab[data-lb-mode]').forEach((btn) => {
    btn.addEventListener('click', () => loadPage(1, btn.dataset.lbMode));
});
document.getElementById('prev-btn')?.addEventListener('click', () => loadPage(currentPage - 1));
document.getElementById('next-btn')?.addEventListener('click', () => loadPage(currentPage + 1));
loadPage(1, 'all');
