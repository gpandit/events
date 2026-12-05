import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {createApp} from '../src/app.js';
import {createDemoGateway} from '../src/gateways/demo.js';
import {SaleService} from '../src/sales.js';
import {fakeClock, silentLogger, tempStore, testCatalogue, testConfig} from './helpers.js';

let env;

beforeEach(async () => {
    const temp = await tempStore();
    const clock = fakeClock(new Date().toISOString());
    const config = testConfig({TILL_PUBLIC_URL: 'http://localhost'});
    const catalogue = testCatalogue();
    const gateway = createDemoGateway(config);
    const sales = new SaleService({store: temp.store, catalogue, gateway, config, now: clock.now, logger: silentLogger});
    const app = createApp({config, catalogue, sales, gateway, now: clock.now});
    const server = await new Promise((resolve) => {
        const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });

    env = {...temp, clock, server, base: `http://127.0.0.1:${server.address().port}`};
});

afterEach(async () => {
    await new Promise((resolve) => {
        env.server.closeAllConnections();
        env.server.close(resolve);
    });
    await env.cleanup();
});

async function call(path, {method = 'GET', body, cookie, headers = {}} = {}) {
    const response = await fetch(`${env.base}${path}`, {
        method,
        redirect: 'manual',
        headers: {
            ...(body === undefined ? {} : {'Content-Type': 'application/json'}),
            ...(cookie ? {Cookie: cookie} : {}),
            ...headers,
        },
        body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    const text = await response.text();
    let json = null;
    try {
        json = JSON.parse(text);
    } catch {
        json = null;
    }

    return {status: response.status, headers: response.headers, text, json};
}

async function signIn() {
    const response = await call('/api/login', {method: 'POST', body: {pin: '1234'}});

    return response.headers.get('set-cookie').split(';')[0];
}

test('pages redirect to the login screen when signed out', async () => {
    for (const path of ['/', '/display']) {
        const response = await call(path);
        assert.equal(response.status, 303, path);
        assert.equal(response.headers.get('location'), '/login');
    }

    assert.equal((await call('/login')).status, 200);
    assert.equal((await call('/return?result=success')).status, 200);
});

test('the api rejects requests without a session', async () => {
    for (const [path, method] of [['/api/config', 'GET'], ['/api/sales', 'GET'], ['/api/active-sale', 'GET'], ['/api/sales', 'POST']]) {
        assert.equal((await call(path, {method})).status, 401, `${method} ${path}`);
    }
});

test('signing in sets a hardened cookie that unlocks the till', async () => {
    const response = await call('/api/login', {method: 'POST', body: {pin: '1234'}});
    const cookie = response.headers.get('set-cookie');

    assert.equal(response.status, 200);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.doesNotMatch(cookie, /Secure/);

    const session = cookie.split(';')[0];
    assert.equal((await call('/', {cookie: session})).status, 200);
    assert.equal((await call('/api/config', {cookie: session})).status, 200);
});

test('a wrong pin is rejected and a tampered cookie is not accepted', async () => {
    assert.equal((await call('/api/login', {method: 'POST', body: {pin: '0000'}})).status, 401);
    assert.equal((await call('/api/login', {method: 'POST', body: {}})).status, 401);
    assert.equal((await call('/api/login', {method: 'POST', body: {pin: ['1234']}})).status, 401);

    const session = await signIn();
    const [name, value] = session.split('=');
    const [expires, signature] = value.split('.');
    const forged = `${name}=${Number(expires) + 1000}.${signature}`;

    assert.equal((await call('/api/config', {cookie: forged})).status, 401);
    assert.equal((await call('/api/config', {cookie: `${name}=garbage`})).status, 401);
});

test('sessions expire after twelve hours', async () => {
    const session = await signIn();

    env.clock.advance(11 * 3_600_000);
    assert.equal((await call('/api/config', {cookie: session})).status, 200);

    env.clock.advance(2 * 3_600_000);
    assert.equal((await call('/api/config', {cookie: session})).status, 401);
});

test('too many wrong pins lock sign-in, even for the right pin', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        assert.equal((await call('/api/login', {method: 'POST', body: {pin: 'nope'}})).status, 401);
    }

    assert.equal((await call('/api/login', {method: 'POST', body: {pin: '1234'}})).status, 429);

    env.clock.advance(16 * 60_000);
    assert.equal((await call('/api/login', {method: 'POST', body: {pin: '1234'}})).status, 200);
});

test('exposes the catalogue to a signed-in till', async () => {
    const response = await call('/api/config', {cookie: await signIn()});

    assert.equal(response.json.currency, 'AED');
    assert.equal(response.json.slotCount, 16);
    assert.deepEqual(response.json.tiles.map((tile) => [tile.id, tile.priceMinor]), [['coffee', 1200], ['juice', 1450]]);
});

test('sends security headers', async () => {
    const response = await call('/login');

    assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('x-powered-by'), null);
});

test('sells a basket, shows the qr, and completes when the customer pays', async () => {
    const cookie = await signIn();

    const created = await call('/api/sales', {
        method: 'POST',
        cookie,
        body: {requestId: 'till-request-1', items: [{id: 'coffee', quantity: 2}, {id: 'juice', quantity: 1}], totalMinor: 1},
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.status, 'pending');
    assert.equal(created.json.totalMinor, 3850);
    assert.match(created.json.qr, /^data:image\/svg\+xml;base64,/);
    assert.equal(created.json.paymentUrl, undefined);
    const paymentUrl = env.store.get(created.json.id).paymentUrl;
    assert.match(paymentUrl, /^http:\/\/localhost\/demo-pay\/[0-9a-f]{24}$/);

    const active = await call('/api/active-sale', {cookie});
    assert.equal(active.json.sale.id, created.json.id);
    assert.ok(active.json.sale.qr);

    const payPath = new URL(paymentUrl).pathname;
    const payPage = await call(payPath);
    assert.equal(payPage.status, 200);
    assert.match(payPage.text, /38\.50 AED/);
    assert.match(payPage.text, /Walk-in customer/);

    const paid = await call(payPath, {method: 'POST'});
    assert.equal(paid.status, 303);
    assert.equal(paid.headers.get('location'), '/return?result=success');

    env.clock.advance(3000);
    const fresh = await call(`/api/sales/${created.json.id}`, {cookie});
    assert.equal(fresh.json.status, 'paid');
    assert.equal(fresh.json.qr, null);

    const day = await call('/api/sales', {cookie});
    assert.equal(day.json.paidCount, 1);
    assert.equal(day.json.paidTotalMinor, 3850);
    assert.equal(day.json.sales[0].number, 1);

    const cancel = await call(`/api/sales/${created.json.id}/cancel`, {method: 'POST', cookie});
    assert.equal(cancel.status, 409);
});

test('cancelling a sale clears the display', async () => {
    const cookie = await signIn();
    const created = await call('/api/sales', {method: 'POST', cookie, body: {requestId: 'till-request-2', items: [{id: 'coffee', quantity: 1}]}});

    const cancelled = await call(`/api/sales/${created.json.id}/cancel`, {method: 'POST', cookie});
    assert.equal(cancelled.json.status, 'cancelled');
    assert.equal((await call('/api/active-sale', {cookie})).json.sale, null);
});

test('rejects bad sale requests', async () => {
    const cookie = await signIn();

    const unknown = await call('/api/sales', {method: 'POST', cookie, body: {requestId: 'till-request-3', items: [{id: 'tea', quantity: 1}]}});
    assert.equal(unknown.status, 422);

    const malformed = await call('/api/sales', {method: 'POST', cookie, body: '{not json'});
    assert.equal(malformed.status, 400);
    assert.equal(malformed.json.message, 'Invalid request body');

    const notJson = await call('/api/sales', {method: 'POST', cookie, body: 'items=1', headers: {'Content-Type': 'text/plain'}});
    assert.equal(notJson.status, 422);

    assert.equal((await call('/api/sales/not-a-uuid', {cookie})).status, 404);
});

test('unknown routes return 404 and demo links are validated', async () => {
    assert.equal((await call('/api/nothing')).status, 404);
    assert.equal((await call('/nothing')).status, 404);
    assert.equal((await call('/demo-pay/zzzz')).status, 404);
    assert.equal((await call('/demo-pay/000000000000000000000000', {method: 'POST'})).status, 404);
    assert.deepEqual((await call('/healthz')).json, {status: 'ok'});
});

test('signing out clears the cookie', async () => {
    const response = await call('/api/logout', {method: 'POST'});

    assert.match(response.headers.get('set-cookie'), /till_session=;/);
});
