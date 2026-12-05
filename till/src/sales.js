import {randomUUID} from 'node:crypto';
import {SLOT_COUNT} from './catalogue.js';
import {GatewayError, HttpError} from './errors.js';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
const SALE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_QUANTITY = 99;
const MAX_TOTAL_MINOR = 10_000_000;
const OPEN_CHECK_INTERVAL_MS = 2_000;
const CLOSED_CHECK_INTERVAL_MS = 60_000;
const WATCH_AFTER_EXPIRY_MS = 60 * 60_000;
const PAID_VISIBLE_MS = 8_000;

export class SaleService {
    constructor({store, catalogue, gateway, config, now = Date.now, logger = console}) {
        this.store = store;
        this.tiles = new Map(catalogue.map((tile) => [tile.id, tile]));
        this.gateway = gateway;
        this.config = config;
        this.now = now;
        this.logger = logger;
        this.creating = new Map();
        this.checking = new Map();
        this.dayFormat = new Intl.DateTimeFormat('en-CA', {
            timeZone: config.timezone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        });
    }

    async create({requestId, items}) {
        if (typeof requestId !== 'string' || !REQUEST_ID_PATTERN.test(requestId)) {
            throw new HttpError(422, 'requestId must be 8-64 letters, numbers or dashes');
        }

        const existing = this.store.list((sale) => sale.requestId === requestId)[0];
        if (existing) {
            return existing;
        }

        const inFlight = this.creating.get(requestId);
        if (inFlight) {
            return inFlight;
        }

        const lines = this.buildLines(items);
        const promise = this.createSale(requestId, lines).finally(() => this.creating.delete(requestId));
        this.creating.set(requestId, promise);

        return promise;
    }

    async get(id) {
        const sale = this.find(id);
        await this.refresh(sale);

        return sale;
    }

    async cancel(id) {
        const sale = this.find(id);
        await this.refresh(sale, {force: true});

        if (sale.status === 'paid') {
            throw new HttpError(409, 'This sale has already been paid');
        }

        if (sale.status === 'pending' || sale.status === 'failed') {
            sale.status = 'cancelled';
            await this.store.save(sale);
        }

        return sale;
    }

    async active() {
        const candidate = this.latestVisible();
        if (candidate?.status !== 'pending') {
            return candidate;
        }

        await this.refresh(candidate);

        return this.latestVisible();
    }

    list(date) {
        const day = DAY_PATTERN.test(date ?? '') ? date : this.dayOf(this.iso());
        const sales = this.store
            .list((sale) => this.dayOf(sale.createdAt) === day)
            .sort((a, b) => b.number - a.number);
        const paid = sales.filter((sale) => sale.status === 'paid');

        return {
            date: day,
            sales,
            paidCount: paid.length,
            paidTotalMinor: paid.reduce((sum, sale) => sum + sale.totalMinor, 0),
        };
    }

    async reconcile() {
        const now = this.now();
        const watched = this.store.list((sale) => sale.status !== 'paid' && now <= Date.parse(sale.watchUntil));

        for (const sale of watched) {
            await this.refresh(sale);
        }
    }

    buildLines(items) {
        if (!Array.isArray(items) || items.length === 0 || items.length > SLOT_COUNT) {
            throw new HttpError(422, 'The basket is empty or has too many items');
        }

        const seen = new Set();
        const lines = items.map((item) => {
            const tile = this.tiles.get(item?.id);
            if (!tile) {
                throw new HttpError(422, 'The basket contains an unknown product');
            }
            if (seen.has(tile.id)) {
                throw new HttpError(422, 'The basket lists the same product twice');
            }
            seen.add(tile.id);

            if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
                throw new HttpError(422, `Quantity must be a whole number between 1 and ${MAX_QUANTITY}`);
            }

            return {
                id: tile.id,
                name: tile.name,
                quantity: item.quantity,
                unitMinor: tile.priceMinor,
                totalMinor: tile.priceMinor * item.quantity,
            };
        });

        const total = lines.reduce((sum, line) => sum + line.totalMinor, 0);
        if (total > MAX_TOTAL_MINOR) {
            throw new HttpError(422, 'The basket total is above the limit for a single sale');
        }

        return lines;
    }

    async createSale(requestId, lines) {
        const now = this.now();
        const expiresAt = new Date(now + this.config.paymentExpiryMinutes * 60_000);
        const sale = {
            id: randomUUID(),
            number: this.store.nextNumber(),
            requestId,
            status: 'pending',
            lines,
            totalMinor: lines.reduce((sum, line) => sum + line.totalMinor, 0),
            currency: this.config.currency,
            customer: {...this.config.customer},
            gateway: this.gateway.name,
            reference: null,
            paymentUrl: null,
            createdAt: new Date(now).toISOString(),
            expiresAt: expiresAt.toISOString(),
            watchUntil: new Date(expiresAt.getTime() + WATCH_AFTER_EXPIRY_MS).toISOString(),
            lastCheckedAt: null,
            paidAt: null,
        };

        try {
            const payment = await this.gateway.createPayment({
                sale,
                customer: sale.customer,
                description: `${this.config.businessName} - sale #${sale.number}`,
                expiresAt,
            });
            sale.reference = payment.reference;
            sale.paymentUrl = payment.paymentUrl;
        } catch (error) {
            if (!(error instanceof GatewayError)) {
                throw error;
            }
            this.logger.error(`Could not create payment for sale #${sale.number}: ${error.message}`);
            throw new HttpError(502, 'Could not create the payment link. Check the gateway settings and try again.');
        }

        await this.store.save(sale);

        return sale;
    }

    find(id) {
        const sale = SALE_ID_PATTERN.test(id) ? this.store.get(id) : null;
        if (!sale) {
            throw new HttpError(404, 'Sale not found');
        }

        return sale;
    }

    latestVisible() {
        const now = this.now();
        const visible = this.store.list((sale) => (
            (sale.status === 'pending' && now < Date.parse(sale.expiresAt))
            || (sale.status === 'paid' && now - Date.parse(sale.paidAt) < PAID_VISIBLE_MS)
        ));

        return visible.reduce((latest, sale) => (latest === null || sale.number > latest.number ? sale : latest), null);
    }

    refresh(sale, {force = false} = {}) {
        const now = this.now();
        if (sale.status === 'paid' || now > Date.parse(sale.watchUntil)) {
            return Promise.resolve(sale);
        }

        const interval = sale.status === 'pending' ? OPEN_CHECK_INTERVAL_MS : CLOSED_CHECK_INTERVAL_MS;
        if (!force && sale.lastCheckedAt && now - Date.parse(sale.lastCheckedAt) < interval) {
            return Promise.resolve(sale);
        }

        const running = this.checking.get(sale.id);
        if (running) {
            return running;
        }

        const promise = this.check(sale).finally(() => this.checking.delete(sale.id));
        this.checking.set(sale.id, promise);

        return promise;
    }

    async check(sale) {
        let result;
        try {
            result = await this.gateway.getPayment(sale.reference);
        } catch (error) {
            this.logger.error(`Could not check payment for sale #${sale.number}: ${error.message}`);
            return sale;
        }

        sale.lastCheckedAt = this.iso();
        this.apply(sale, result.status);
        await this.store.save(sale);

        return sale;
    }

    apply(sale, gatewayStatus) {
        const now = this.now();

        if (gatewayStatus === 'paid') {
            if (sale.status !== 'paid') {
                sale.status = 'paid';
                sale.paidAt = this.iso();
            }
            return;
        }

        if (sale.status !== 'pending') {
            return;
        }

        if (gatewayStatus === 'failed' || gatewayStatus === 'cancelled') {
            sale.status = gatewayStatus;
        } else if (now >= Date.parse(sale.expiresAt)) {
            sale.status = 'expired';
        }
    }

    dayOf(iso) {
        return this.dayFormat.format(new Date(iso));
    }

    iso() {
        return new Date(this.now()).toISOString();
    }
}
