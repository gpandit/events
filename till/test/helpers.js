import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {parseCatalogue} from '../src/catalogue.js';
import {loadConfig} from '../src/config.js';
import {GatewayError} from '../src/errors.js';
import {SaleStore} from '../src/store.js';

export const baseEnv = {
    TILL_PIN: '1234',
    TILL_SESSION_SECRET: 's'.repeat(40),
    TILL_GATEWAY: 'demo',
    TILL_PUBLIC_URL: 'https://till.example.com',
};

export const testConfig = (overrides = {}) => loadConfig({...baseEnv, ...overrides});

export const testCatalogue = () => parseCatalogue({
    tiles: [
        {id: 'coffee', name: 'Coffee', price: 12},
        {id: 'juice', name: 'Juice', price: 14.5},
    ],
});

export const silentLogger = {error() {}};

export function fakeGateway() {
    const payments = new Map();

    return {
        name: 'fake',
        created: [],
        checks: 0,
        failCreate: false,
        failCheck: false,

        async createPayment(input) {
            if (this.failCreate) {
                throw new GatewayError('boom');
            }
            const reference = `pay_${this.created.length + 1}`;
            this.created.push(input);
            payments.set(reference, 'pending');

            return {reference, paymentUrl: `https://pay.example.com/${reference}`};
        },

        async getPayment(reference) {
            this.checks += 1;
            if (this.failCheck) {
                throw new GatewayError('down');
            }

            return {status: payments.get(reference) ?? 'pending'};
        },

        setStatus(reference, status) {
            payments.set(reference, status);
        },
    };
}

export async function tempStore() {
    const directory = await mkdtemp(path.join(tmpdir(), 'till-test-'));

    return {
        store: await SaleStore.open(directory),
        directory,
        cleanup: () => rm(directory, {recursive: true, force: true}),
    };
}

export function fakeClock(start = '2026-12-05T10:00:00Z') {
    let time = Date.parse(start);

    return {
        now: () => time,
        advance: (ms) => {
            time += ms;
        },
    };
}
