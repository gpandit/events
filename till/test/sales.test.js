import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {parseCatalogue} from '../src/catalogue.js';
import {HttpError} from '../src/errors.js';
import {SaleService} from '../src/sales.js';
import {fakeClock, fakeGateway, silentLogger, tempStore, testCatalogue, testConfig} from './helpers.js';

let env;

beforeEach(async () => {
    const temp = await tempStore();
    const clock = fakeClock();
    const gateway = fakeGateway();
    const build = (overrides = {}) => new SaleService({
        store: temp.store,
        catalogue: testCatalogue(),
        gateway,
        config: testConfig(overrides),
        now: clock.now,
        logger: silentLogger,
    });
    env = {...temp, clock, gateway, sales: build(), build};
});

afterEach(async () => {
    await env.cleanup();
});

const basket = [{id: 'coffee', quantity: 2}, {id: 'juice', quantity: 1}];
let requestCounter = 0;
const nextRequestId = () => `request-${String(++requestCounter).padStart(4, '0')}`;
const createSale = (items = basket) => env.sales.create({requestId: nextRequestId(), items});
const rejection = (promise, status) => assert.rejects(promise, (error) => error instanceof HttpError && error.status === status);

test('prices the sale from the catalogue and asks the gateway for a link', async () => {
    const sale = await createSale();

    assert.equal(sale.number, 1);
    assert.equal(sale.status, 'pending');
    assert.equal(sale.totalMinor, 3850);
    assert.equal(sale.currency, 'AED');
    assert.deepEqual(sale.lines.map((line) => [line.id, line.quantity, line.unitMinor, line.totalMinor]), [
        ['coffee', 2, 1200, 2400],
        ['juice', 1, 1450, 1450],
    ]);
    assert.equal(sale.paymentUrl, 'https://pay.example.com/pay_1');
    assert.equal(sale.customer.name, 'Walk-in customer');
    assert.equal(env.gateway.created.length, 1);
    assert.equal(env.gateway.created[0].sale.totalMinor, 3850);
    assert.equal(env.gateway.created[0].description, 'Till - sale #1');
    assert.equal(env.gateway.created[0].expiresAt.toISOString(), '2026-12-05T10:10:00.000Z');
});

test('ignores prices sent by the client', async () => {
    const sale = await createSale([{id: 'coffee', quantity: 1, price: 1, unitMinor: 1, totalMinor: 1}]);

    assert.equal(sale.totalMinor, 1200);
});

test('rejects invalid baskets', async () => {
    await rejection(createSale([]), 422);
    await rejection(createSale('coffee'), 422);
    await rejection(createSale([{id: 'tea', quantity: 1}]), 422);
    await rejection(createSale([{id: 'coffee', quantity: 1}, {id: 'coffee', quantity: 1}]), 422);

    for (const quantity of [0, -1, 1.5, 100, '2', null]) {
        await rejection(createSale([{id: 'coffee', quantity}]), 422);
    }

    assert.equal(env.gateway.created.length, 0);
});

test('rejects a malformed request id', async () => {
    await rejection(env.sales.create({requestId: 'short', items: basket}), 422);
    await rejection(env.sales.create({requestId: undefined, items: basket}), 422);
});

test('rejects a total above the single-sale limit', async () => {
    const sales = new SaleService({
        store: env.store,
        catalogue: parseCatalogue({tiles: [{id: 'yacht', name: 'Yacht', price: 50000}]}),
        gateway: env.gateway,
        config: testConfig(),
        now: env.clock.now,
        logger: silentLogger,
    });

    await rejection(sales.create({requestId: nextRequestId(), items: [{id: 'yacht', quantity: 3}]}), 422);
    assert.equal((await sales.create({requestId: nextRequestId(), items: [{id: 'yacht', quantity: 2}]})).totalMinor, 10_000_000);
});

test('a repeated request id returns the same sale without a second link', async () => {
    const requestId = 'retry-request-1';
    const first = await env.sales.create({requestId, items: basket});
    const second = await env.sales.create({requestId, items: basket});

    assert.equal(second.id, first.id);
    assert.equal(env.gateway.created.length, 1);
});

test('concurrent requests with one request id create a single sale', async () => {
    const requestId = 'double-click-1';
    const [first, second] = await Promise.all([
        env.sales.create({requestId, items: basket}),
        env.sales.create({requestId, items: basket}),
    ]);

    assert.equal(first.id, second.id);
    assert.equal(env.gateway.created.length, 1);
    assert.equal(env.store.list(() => true).length, 1);
});

test('a gateway failure surfaces as 502 and stores nothing', async () => {
    env.gateway.failCreate = true;

    await rejection(createSale(), 502);
    assert.equal(env.store.list(() => true).length, 0);

    env.gateway.failCreate = false;
    assert.equal((await createSale()).status, 'pending');
});

test('marks the sale paid once the gateway reports it', async () => {
    const sale = await createSale();
    env.gateway.setStatus(sale.reference, 'paid');
    env.clock.advance(3000);

    const fresh = await env.sales.get(sale.id);

    assert.equal(fresh.status, 'paid');
    assert.equal(fresh.paidAt, '2026-12-05T10:00:03.000Z');
});

test('does not hammer the gateway while polling', async () => {
    const sale = await createSale();

    await env.sales.get(sale.id);
    await env.sales.get(sale.id);
    assert.equal(env.gateway.checks, 1);

    env.clock.advance(2500);
    await env.sales.get(sale.id);
    assert.equal(env.gateway.checks, 2);
});

test('concurrent polls share one gateway check', async () => {
    const sale = await createSale();

    await Promise.all([env.sales.get(sale.id), env.sales.get(sale.id), env.sales.get(sale.id)]);

    assert.equal(env.gateway.checks, 1);
});

test('a gateway outage during polling leaves the sale pending', async () => {
    const sale = await createSale();
    env.gateway.failCheck = true;

    assert.equal((await env.sales.get(sale.id)).status, 'pending');
});

test('failed and cancelled gateway statuses close the sale', async () => {
    const failed = await createSale();
    env.gateway.setStatus(failed.reference, 'failed');
    const cancelled = await createSale();
    env.gateway.setStatus(cancelled.reference, 'cancelled');
    env.clock.advance(3000);

    assert.equal((await env.sales.get(failed.id)).status, 'failed');
    assert.equal((await env.sales.get(cancelled.id)).status, 'cancelled');
});

test('expires an unpaid sale after the payment window', async () => {
    const sale = await createSale();
    env.clock.advance(10 * 60_000 + 1000);

    assert.equal((await env.sales.get(sale.id)).status, 'expired');
});

test('cancel closes a pending sale and is idempotent', async () => {
    const sale = await createSale();

    assert.equal((await env.sales.cancel(sale.id)).status, 'cancelled');
    assert.equal((await env.sales.cancel(sale.id)).status, 'cancelled');
});

test('cancel refuses a sale the customer has just paid', async () => {
    const sale = await createSale();
    env.gateway.setStatus(sale.reference, 'paid');

    await rejection(env.sales.cancel(sale.id), 409);
    assert.equal((await env.sales.get(sale.id)).status, 'paid');
});

test('a payment made after cancelling is still picked up by the reconciler', async () => {
    const sale = await createSale();
    await env.sales.cancel(sale.id);
    env.gateway.setStatus(sale.reference, 'paid');
    env.clock.advance(61_000);

    await env.sales.reconcile();

    assert.equal(env.store.get(sale.id).status, 'paid');
});

test('the reconciler stops watching a sale an hour after it expired', async () => {
    const sale = await createSale();
    await env.sales.cancel(sale.id);
    env.clock.advance((10 + 61) * 60_000);
    const checksBefore = env.gateway.checks;

    await env.sales.reconcile();

    assert.equal(env.gateway.checks, checksBefore);
});

test('the reconciler skips paid sales', async () => {
    const sale = await createSale();
    env.gateway.setStatus(sale.reference, 'paid');
    env.clock.advance(3000);
    await env.sales.get(sale.id);
    const checksBefore = env.gateway.checks;

    await env.sales.reconcile();

    assert.equal(env.gateway.checks, checksBefore);
});

test('rejects unknown and malformed sale ids', async () => {
    await rejection(env.sales.get('not-a-uuid'), 404);
    await rejection(env.sales.get('00000000-0000-4000-8000-000000000000'), 404);
    await rejection(env.sales.cancel('00000000-0000-4000-8000-000000000000'), 404);
});

test('the display shows the newest pending sale, then the paid sale briefly', async () => {
    assert.equal(await env.sales.active(), null);

    const older = await createSale();
    const newer = await createSale();
    assert.equal((await env.sales.active()).id, newer.id);

    await env.sales.cancel(newer.id);
    assert.equal((await env.sales.active()).id, older.id);

    env.gateway.setStatus(older.reference, 'paid');
    env.clock.advance(3000);
    const paid = await env.sales.active();
    assert.equal(paid.status, 'paid');

    env.clock.advance(9000);
    assert.equal(await env.sales.active(), null);
});

test('lists a day of sales with paid totals in the configured time zone', async () => {
    const paid = await createSale();
    env.gateway.setStatus(paid.reference, 'paid');
    env.clock.advance(3000);
    await env.sales.get(paid.id);
    await createSale([{id: 'coffee', quantity: 1}]);

    const today = env.sales.list('2026-12-05');
    assert.equal(today.date, '2026-12-05');
    assert.deepEqual(today.sales.map((sale) => sale.number), [2, 1]);
    assert.equal(today.paidCount, 1);
    assert.equal(today.paidTotalMinor, 3850);

    assert.equal(env.sales.list('2026-12-06').sales.length, 0);
    assert.equal(env.sales.list('garbage').date, '2026-12-05');
});

test('day boundaries follow the till time zone', async () => {
    env.clock.advance(11 * 3_600_000);
    await createSale();

    assert.equal(env.sales.list('2026-12-06').sales.length, 1);
    assert.equal(env.sales.list('2026-12-05').sales.length, 0);

    const utcSales = env.build({TILL_TIMEZONE: 'UTC'});
    assert.equal(utcSales.list('2026-12-05').sales.length, 1);
});
