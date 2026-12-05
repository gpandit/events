import {api} from './api.js';
import {el, newRequestId} from './dom.js';
import {formatMoney} from './money.js';

const POLL_MS = 2000;
const COLOUR_COUNT = 8;
const CLOSED_MESSAGES = {
    failed: 'The payment failed. Ask the customer to try again.',
    cancelled: 'This payment was cancelled.',
    expired: 'The payment link expired.',
};

const $ = (id) => document.getElementById(id);

const state = {
    config: null,
    basket: new Map(),
    sale: null,
    qr: null,
    submitting: false,
    pollTimer: null,
    countdownTimer: null,
};

const badges = new Map();

function tileOf(id) {
    return state.config.tiles.find((tile) => tile.id === id);
}

function basketTotal() {
    let total = 0;
    for (const [id, quantity] of state.basket) {
        total += tileOf(id).priceMinor * quantity;
    }

    return total;
}

function money(minor) {
    return formatMoney(minor, state.config.currency);
}

function renderGrid() {
    const grid = $('grid');
    grid.replaceChildren();
    badges.clear();

    for (let slot = 0; slot < state.config.slotCount; slot += 1) {
        const tile = state.config.tiles[slot];
        if (!tile) {
            grid.append(el('div', {className: 'tile tile--empty', attrs: {'aria-hidden': 'true'}}));
            continue;
        }

        const button = el('button', {
            className: `tile tile--c${slot % COLOUR_COUNT}`,
            attrs: {type: 'button', 'data-testid': `tile-${tile.id}`},
        });
        if (tile.color) {
            button.style.background = tile.color;
        }
        if (tile.image) {
            button.classList.add('tile--image');
            button.append(el('img', {attrs: {src: tile.image, alt: '', loading: 'lazy'}}));
        }

        const badge = el('span', {className: 'tile-badge'});
        badge.hidden = true;
        badges.set(tile.id, badge);

        button.append(
            badge,
            el('span', {className: 'tile-name', text: tile.name}),
            el('span', {className: 'tile-price', text: money(tile.priceMinor)}),
        );
        button.addEventListener('click', () => changeQuantity(tile.id, 1));
        grid.append(button);
    }
}

function changeQuantity(id, delta) {
    const next = (state.basket.get(id) ?? 0) + delta;
    if (next <= 0) {
        state.basket.delete(id);
    } else {
        state.basket.set(id, next);
    }
    hideBasketError();
    renderBasket();
}

function renderBasket() {
    const lines = $('basket-lines');
    lines.replaceChildren();

    for (const [id, quantity] of state.basket) {
        const tile = tileOf(id);
        const minus = el('button', {text: '−', attrs: {type: 'button', 'aria-label': `Remove one ${tile.name}`}});
        const plus = el('button', {text: '+', attrs: {type: 'button', 'aria-label': `Add one ${tile.name}`}});
        minus.addEventListener('click', () => changeQuantity(id, -1));
        plus.addEventListener('click', () => changeQuantity(id, 1));

        lines.append(el('li', {className: 'line'},
            el('span', {className: 'line-name', text: tile.name}),
            el('span', {className: 'line-total', text: money(tile.priceMinor * quantity)}),
            el('div', {className: 'line-controls'},
                minus,
                el('span', {className: 'line-quantity', text: String(quantity)}),
                plus,
                el('span', {className: 'muted', text: `${money(tile.priceMinor)} each`}),
            ),
        ));
    }

    for (const [id, badge] of badges) {
        const quantity = state.basket.get(id) ?? 0;
        badge.hidden = quantity === 0;
        badge.textContent = String(quantity);
    }

    $('basket-total').textContent = money(basketTotal());
    $('collect-button').disabled = state.basket.size === 0 || state.submitting;
    $('clear-button').disabled = state.basket.size === 0 || state.submitting;
}

function showBasketError(message) {
    const node = $('basket-error');
    node.textContent = message;
    node.hidden = false;
}

function hideBasketError() {
    $('basket-error').hidden = true;
}

async function collect() {
    if (state.submitting || state.basket.size === 0) {
        return;
    }

    state.submitting = true;
    hideBasketError();
    renderBasket();

    try {
        const sale = await api('/api/sales', {
            method: 'POST',
            body: {
                requestId: newRequestId(),
                items: [...state.basket].map(([id, quantity]) => ({id, quantity})),
            },
        });
        state.qr = sale.qr;
        openSale(sale);
    } catch (error) {
        showBasketError(error.message);
    } finally {
        state.submitting = false;
        renderBasket();
    }
}

function openSale(sale) {
    state.sale = sale;
    $('payment-overlay').hidden = false;
    renderPayment();
    startCountdown();
    schedulePoll();
}

function renderPayment() {
    const sale = state.sale;
    const sheet = $('payment-sheet');
    const phase = sale.status === 'pending' ? 'waiting' : sale.status === 'paid' ? 'paid' : 'closed';
    const wasPhase = sheet.dataset.state;

    sheet.dataset.state = phase;
    $('pay-number').textContent = `Sale #${sale.number}`;
    $('pay-amount').textContent = money(sale.totalMinor);
    $('pay-title').textContent = phase === 'paid' ? 'Paid' : phase === 'closed' ? 'Not paid' : 'Scan to pay';

    if (state.qr && $('pay-qr').getAttribute('src') !== state.qr) {
        $('pay-qr').src = state.qr;
    }

    $('pay-status').textContent = {
        waiting: 'Waiting for the customer to pay…',
        paid: 'Payment received. Thank you!',
        closed: CLOSED_MESSAGES[sale.status] ?? 'This payment is closed.',
    }[phase];

    if (phase !== wasPhase) {
        $(phase === 'waiting' ? 'pay-cancel' : phase === 'paid' ? 'pay-done' : 'pay-back').focus();
    }
}

function startCountdown() {
    clearInterval(state.countdownTimer);
    const tick = () => {
        if (!state.sale || state.sale.status !== 'pending') {
            clearInterval(state.countdownTimer);
            return;
        }
        const seconds = Math.max(0, Math.round((Date.parse(state.sale.expiresAt) - Date.now()) / 1000));
        const minutes = Math.floor(seconds / 60);
        $('pay-countdown').textContent = `Link expires in ${minutes}:${String(seconds % 60).padStart(2, '0')}`;
    };
    tick();
    state.countdownTimer = setInterval(tick, 1000);
}

function schedulePoll() {
    clearTimeout(state.pollTimer);
    if (state.sale?.status === 'pending') {
        state.pollTimer = setTimeout(poll, POLL_MS);
    }
}

async function poll() {
    const current = state.sale;
    if (!current) {
        return;
    }

    try {
        const fresh = await api(`/api/sales/${current.id}`);
        if (state.sale?.id === fresh.id) {
            applySale(fresh);
        }
    } catch (error) {
        if (state.sale?.id === current.id) {
            $('pay-status').textContent = `${error.message}. Retrying…`;
        }
    }

    schedulePoll();
}

function applySale(sale) {
    state.sale = sale;
    if (sale.status === 'paid') {
        state.basket.clear();
        renderBasket();
    }
    renderPayment();
}

async function cancelPayment() {
    const sale = state.sale;
    $('pay-cancel').disabled = true;

    try {
        await api(`/api/sales/${sale.id}/cancel`, {method: 'POST'});
        closePayment();
    } catch (error) {
        $('pay-status').textContent = error.message;
        await poll();
    } finally {
        $('pay-cancel').disabled = false;
    }
}

function closePayment() {
    clearTimeout(state.pollTimer);
    clearInterval(state.countdownTimer);
    state.sale = null;
    state.qr = null;
    $('payment-overlay').hidden = true;
}

async function openSales(date) {
    const query = date ? `?date=${encodeURIComponent(date)}` : '';
    const data = await api(`/api/sales${query}`);

    $('sales-date').value = data.date;
    $('sales-summary').textContent = `${data.paidCount} paid · ${formatMoney(data.paidTotalMinor, data.currency)}`;

    const list = $('sales-list');
    list.replaceChildren();
    if (data.sales.length === 0) {
        list.append(el('li', {className: 'muted', text: 'No sales on this day.'}));
    }
    for (const sale of data.sales) {
        const time = new Date(sale.createdAt).toLocaleTimeString('en', {hour: '2-digit', minute: '2-digit'});
        list.append(el('li', {className: 'sale-row'},
            el('strong', {text: `#${sale.number}`}),
            el('span', {},
                el('span', {text: time}),
                el('div', {className: 'sale-items', text: sale.lines.map((line) => `${line.quantity}× ${line.name}`).join(', ')}),
            ),
            el('strong', {text: formatMoney(sale.totalMinor, sale.currency)}),
            el('span', {className: `pill pill--${sale.status}`, text: sale.status}),
        ));
    }

    $('sales-panel').hidden = false;
}

async function showSalesSafely(date) {
    try {
        await openSales(date);
    } catch (error) {
        showBasketError(error.message);
    }
}

async function start() {
    state.config = await api('/api/config');
    document.title = state.config.businessName;
    $('business-name').textContent = state.config.businessName;
    renderGrid();
    renderBasket();

    $('collect-button').addEventListener('click', collect);
    $('clear-button').addEventListener('click', () => {
        state.basket.clear();
        renderBasket();
    });
    $('pay-cancel').addEventListener('click', cancelPayment);
    $('pay-back').addEventListener('click', closePayment);
    $('pay-done').addEventListener('click', closePayment);
    $('sales-button').addEventListener('click', () => showSalesSafely());
    $('sales-date').addEventListener('change', (event) => showSalesSafely(event.target.value));
    $('sales-close').addEventListener('click', () => {
        $('sales-panel').hidden = true;
    });
    $('logout-button').addEventListener('click', async () => {
        await api('/api/logout', {method: 'POST'});
        window.location.href = '/login';
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            $('sales-panel').hidden = true;
        }
    });

    const {sale} = await api('/api/active-sale');
    if (sale) {
        state.qr = sale.qr;
        openSale(sale);
    }
}

start().catch((error) => {
    showBasketError(error.message);
});
