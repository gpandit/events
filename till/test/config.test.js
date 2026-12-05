import assert from 'node:assert/strict';
import {test} from 'node:test';
import {loadConfig} from '../src/config.js';
import {ConfigError} from '../src/errors.js';
import {baseEnv} from './helpers.js';

const load = (overrides) => loadConfig({...baseEnv, ...overrides});

test('applies defaults', () => {
    const config = load({});

    assert.equal(config.port, 3000);
    assert.equal(config.currency, 'AED');
    assert.equal(config.timezone, 'Asia/Dubai');
    assert.equal(config.paymentExpiryMinutes, 10);
    assert.equal(config.customer.name, 'Walk-in customer');
    assert.equal(config.customer.email, null);
    assert.equal(config.ziina, null);
});

test('trims the trailing slash from the public url', () => {
    assert.equal(load({TILL_PUBLIC_URL: 'https://till.example.com///'}).publicUrl, 'https://till.example.com');
});

test('requires pin, session secret, gateway and public url', () => {
    for (const name of ['TILL_PIN', 'TILL_SESSION_SECRET', 'TILL_GATEWAY', 'TILL_PUBLIC_URL']) {
        assert.throws(() => load({[name]: ''}), {message: new RegExp(`${name} is required`)});
    }
});

test('rejects a short session secret', () => {
    assert.throws(() => load({TILL_SESSION_SECRET: 'short'}), /at least 32/);
});

test('rejects an unknown gateway', () => {
    assert.throws(() => load({TILL_GATEWAY: 'geidea'}), ConfigError);
});

test('rejects invalid values', () => {
    assert.throws(() => load({TILL_PUBLIC_URL: 'till.example.com'}), /http/);
    assert.throws(() => load({TILL_CURRENCY: 'DIRHAM'}), /3-letter/);
    assert.throws(() => load({TILL_TIMEZONE: 'Mars/Base'}), /time zone/);
    assert.throws(() => load({PORT: '99999'}), /PORT/);
    assert.throws(() => load({TILL_PAYMENT_EXPIRY_MINUTES: '1'}), /TILL_PAYMENT_EXPIRY_MINUTES/);
});

test('ziina needs a token and a strict test flag', () => {
    assert.throws(() => load({TILL_GATEWAY: 'ziina'}), /ZIINA_API_TOKEN is required/);
    assert.throws(() => load({TILL_GATEWAY: 'ziina', ZIINA_API_TOKEN: 't', ZIINA_TEST_MODE: 'yes'}), /exactly "true" or "false"/);

    const config = load({TILL_GATEWAY: 'ziina', ZIINA_API_TOKEN: 't', ZIINA_TEST_MODE: 'true'});
    assert.equal(config.ziina.apiToken, 't');
    assert.equal(config.ziina.testMode, true);
});

test('customer details come from the environment', () => {
    const config = load({TILL_CUSTOMER_NAME: 'Guest', TILL_CUSTOMER_EMAIL: 'till@example.com', TILL_CUSTOMER_PHONE: '+971500000000'});

    assert.deepEqual({...config.customer}, {name: 'Guest', email: 'till@example.com', phone: '+971500000000'});
});
