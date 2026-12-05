import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {SLOT_COUNT, loadCatalogue, parseCatalogue} from '../src/catalogue.js';
import {ConfigError} from '../src/errors.js';
import {formatMinor, toMinorUnits} from '../src/money.js';

const tile = (overrides = {}) => ({id: 'coffee', name: 'Coffee', price: 12, ...overrides});
const parse = (...tiles) => parseCatalogue({tiles});

test('converts prices to minor units without float drift', () => {
    assert.equal(toMinorUnits(12), 1200);
    assert.equal(toMinorUnits(14.5), 1450);
    assert.equal(toMinorUnits(0.1 + 0.2), 30);
    assert.equal(toMinorUnits(0.29), 29);
    assert.equal(toMinorUnits(19.99), 1999);
});

test('rejects prices that are not positive amounts with two decimals', () => {
    for (const bad of [0, -1, 12.345, NaN, Infinity, '12', null, undefined]) {
        assert.equal(toMinorUnits(bad), null, String(bad));
    }
});

test('formats minor units for logs and demo pages', () => {
    assert.equal(formatMinor(1450, 'AED'), '14.50 AED');
});

test('parses a valid tile and freezes it', () => {
    const [parsed] = parse(tile({image: '/assets/tiles/coffee.jpg', color: '#112233'}));

    assert.deepEqual({...parsed}, {
        id: 'coffee',
        name: 'Coffee',
        priceMinor: 1200,
        image: '/assets/tiles/coffee.jpg',
        color: '#112233',
    });
    assert.ok(Object.isFrozen(parsed));
});

test('rejects an empty or oversized tile list', () => {
    assert.throws(() => parseCatalogue({tiles: []}), ConfigError);
    assert.throws(() => parseCatalogue({}), ConfigError);

    const tooMany = Array.from({length: SLOT_COUNT + 1}, (_, index) => tile({id: `item-${index}`}));
    assert.throws(() => parse(...tooMany), /16 slots/);
});

test('accepts exactly the slot count', () => {
    const full = Array.from({length: SLOT_COUNT}, (_, index) => tile({id: `item-${index}`}));

    assert.equal(parse(...full).length, SLOT_COUNT);
});

test('rejects duplicate and malformed ids', () => {
    assert.throws(() => parse(tile(), tile()), /duplicate id/);
    assert.throws(() => parse(tile({id: 'Coffee'})), /"id"/);
    assert.throws(() => parse(tile({id: 'a b'})), /"id"/);
    assert.throws(() => parse(tile({id: undefined})), /"id"/);
});

test('rejects bad names, prices, images and colours', () => {
    assert.throws(() => parse(tile({name: ''})), /"name"/);
    assert.throws(() => parse(tile({name: 'x'.repeat(41)})), /"name"/);
    assert.throws(() => parse(tile({price: 12.345})), /"price"/);
    assert.throws(() => parse(tile({color: 'red'})), /"color"/);

    for (const image of ['//evil.example/x.png', 'http://insecure.example/x.png', 'javascript:alert(1)', '/../secret.png', '/a b.png', 7]) {
        assert.throws(() => parse(tile({image})), /"image"/, String(image));
    }
});

test('accepts https images', () => {
    assert.equal(parse(tile({image: 'https://cdn.example.com/coffee.jpg'}))[0].image, 'https://cdn.example.com/coffee.jpg');
});

test('reports unreadable and invalid product files', async () => {
    await assert.rejects(loadCatalogue('/nonexistent/products.json'), /Cannot read products file/);
    await assert.rejects(loadCatalogue(new URL('../package.json', import.meta.url).pathname), /non-empty "tiles"/);
});

test('the shipped sample products file is valid', async () => {
    const file = new URL('../products.json', import.meta.url).pathname;
    JSON.parse(await readFile(file, 'utf8'));

    assert.ok((await loadCatalogue(file)).length > 0);
});
