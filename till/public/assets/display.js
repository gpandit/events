import {api} from './api.js';
import {el} from './dom.js';
import {formatMoney} from './money.js';

const POLL_MS = 1500;

const $ = (id) => document.getElementById(id);

let shownSaleId = null;
let expiresAt = null;

function renderPending(sale) {
    if (shownSaleId !== sale.id) {
        shownSaleId = sale.id;
        $('pay-number').textContent = `Sale #${sale.number}`;
        $('pay-amount').textContent = formatMoney(sale.totalMinor, sale.currency);
        $('pay-qr').src = sale.qr;
        $('pay-lines').replaceChildren(...sale.lines.map((line) => el('li', {
            text: `${line.quantity} × ${line.name} — ${formatMoney(line.totalMinor, sale.currency)}`,
        })));
    }
    expiresAt = Date.parse(sale.expiresAt);
    renderCountdown();
}

function renderCountdown() {
    if (document.body.dataset.state !== 'pending') {
        return;
    }
    const seconds = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
    $('pay-countdown').textContent = `Link expires in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

async function refresh() {
    try {
        const {sale} = await api('/api/active-sale');
        const state = sale?.status === 'pending' ? 'pending' : sale?.status === 'paid' ? 'paid' : 'idle';
        document.body.dataset.state = state;
        if (state === 'pending') {
            renderPending(sale);
        } else {
            shownSaleId = null;
        }
    } catch {
        document.body.dataset.state = 'idle';
    }

    setTimeout(refresh, POLL_MS);
}

setInterval(renderCountdown, 1000);
refresh();
