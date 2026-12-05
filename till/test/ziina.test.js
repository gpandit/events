import assert from 'node:assert/strict';
import {test} from 'node:test';
import {GatewayError} from '../src/errors.js';
import {createZiinaGateway} from '../src/gateways/ziina.js';
import {testConfig} from './helpers.js';

const config = (overrides = {}) => testConfig({
    TILL_GATEWAY: 'ziina',
    ZIINA_API_TOKEN: 'secret-token',
    ZIINA_TEST_MODE: 'true',
    ...overrides,
});

function stubFetch(handler) {
    const calls = [];
    const fetchImpl = async (url, init) => {
        calls.push({url, init});

        return handler(url, init);
    };

    return {fetchImpl, calls};
}

const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), {status});

test('creates a payment intent and returns its hosted link', async () => {
    const {fetchImpl, calls} = stubFetch(() => jsonResponse({id: 'pi_1', redirect_url: 'https://pay.ziina.com/abc', status: 'requires_payment_instrument'}));
    const gateway = createZiinaGateway(config(), {fetchImpl});

    const payment = await gateway.createPayment({
        sale: {totalMinor: 3850, currency: 'AED'},
        description: 'Till - sale #4',
        expiresAt: new Date('2026-12-05T10:10:00Z'),
    });

    assert.deepEqual(payment, {reference: 'pi_1', paymentUrl: 'https://pay.ziina.com/abc'});
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api-v2.ziina.com/api/payment_intent');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer secret-token');
    assert.deepEqual(JSON.parse(calls[0].init.body), {
        amount: 3850,
        currency_code: 'AED',
        message: 'Till - sale #4',
        success_url: 'https://till.example.com/return?result=success',
        cancel_url: 'https://till.example.com/return?result=cancelled',
        failure_url: 'https://till.example.com/return?result=failed',
        test: true,
        expiry: String(Date.parse('2026-12-05T10:10:00Z')),
    });
});

test('sends test=false outside test mode', async () => {
    const {fetchImpl, calls} = stubFetch(() => jsonResponse({id: 'pi_1', redirect_url: 'https://pay.ziina.com/abc'}));
    const gateway = createZiinaGateway(config({ZIINA_TEST_MODE: 'false'}), {fetchImpl});

    await gateway.createPayment({sale: {totalMinor: 100, currency: 'AED'}, description: 'x', expiresAt: new Date()});

    assert.equal(JSON.parse(calls[0].init.body).test, false);
});

test('rejects a response without a usable https link', async () => {
    for (const body of [{id: 'pi_1'}, {redirect_url: 'https://pay.ziina.com/abc'}, {id: 'pi_1', redirect_url: 'http://pay.ziina.com/abc'}, {id: 'pi_1', redirect_url: 'javascript:alert(1)'}]) {
        const {fetchImpl} = stubFetch(() => jsonResponse(body));
        const gateway = createZiinaGateway(config(), {fetchImpl});

        await assert.rejects(
            gateway.createPayment({sale: {totalMinor: 100, currency: 'AED'}, description: 'x', expiresAt: new Date()}),
            GatewayError,
            JSON.stringify(body),
        );
    }
});

test('turns API errors, bad JSON and network failures into gateway errors', async () => {
    const input = {sale: {totalMinor: 100, currency: 'AED'}, description: 'x', expiresAt: new Date()};

    const unauthorised = createZiinaGateway(config(), {fetchImpl: stubFetch(() => jsonResponse({message: 'nope'}, 401)).fetchImpl});
    await assert.rejects(unauthorised.createPayment(input), /Ziina responded 401/);

    const notJson = createZiinaGateway(config(), {fetchImpl: stubFetch(() => new Response('<html>', {status: 200})).fetchImpl});
    await assert.rejects(notJson.createPayment(input), /not JSON/);

    const offline = createZiinaGateway(config(), {fetchImpl: stubFetch(() => {
        throw new TypeError('fetch failed');
    }).fetchImpl});
    await assert.rejects(offline.createPayment(input), /Could not reach Ziina/);
});

test('maps payment intent statuses', async () => {
    const cases = {
        completed: 'paid',
        failed: 'failed',
        canceled: 'cancelled',
        pending: 'pending',
        requires_payment_instrument: 'pending',
        requires_user_action: 'pending',
        something_new: 'pending',
    };

    for (const [ziinaStatus, expected] of Object.entries(cases)) {
        const {fetchImpl, calls} = stubFetch(() => jsonResponse({id: 'pi_1', status: ziinaStatus}));
        const gateway = createZiinaGateway(config(), {fetchImpl});

        assert.deepEqual(await gateway.getPayment('pi_1'), {status: expected}, ziinaStatus);
        assert.equal(calls[0].url, 'https://api-v2.ziina.com/api/payment_intent/pi_1');
        assert.equal(calls[0].init.method, 'GET');
    }
});

test('encodes the reference in the lookup url', async () => {
    const {fetchImpl, calls} = stubFetch(() => jsonResponse({status: 'completed'}));

    await createZiinaGateway(config(), {fetchImpl}).getPayment('a/b?c');

    assert.equal(calls[0].url, 'https://api-v2.ziina.com/api/payment_intent/a%2Fb%3Fc');
});
