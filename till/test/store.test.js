import assert from 'node:assert/strict';
import {readdir} from 'node:fs/promises';
import {test} from 'node:test';
import {SaleStore} from '../src/store.js';
import {tempStore} from './helpers.js';

test('persists sales and the sale counter across restarts', async () => {
    const {store, directory, cleanup} = await tempStore();
    try {
        const number = store.nextNumber();
        await store.save({id: 'a', number, status: 'pending'});
        await store.save({id: 'a', number, status: 'paid'});

        const reopened = await SaleStore.open(directory);

        assert.equal(reopened.get('a').status, 'paid');
        assert.equal(reopened.nextNumber(), 2);
        assert.deepEqual(await readdir(directory), ['sales.json']);
    } finally {
        await cleanup();
    }
});

test('starts empty when there is no file', async () => {
    const {store, cleanup} = await tempStore();
    try {
        assert.equal(store.get('missing'), null);
        assert.deepEqual(store.list(() => true), []);
        assert.equal(store.nextNumber(), 1);
    } finally {
        await cleanup();
    }
});

test('concurrent saves all land on disk', async () => {
    const {store, directory, cleanup} = await tempStore();
    try {
        await Promise.all(Array.from({length: 20}, (_, index) => store.save({id: `s${index}`, number: index + 1})));

        assert.equal((await SaleStore.open(directory)).list(() => true).length, 20);
    } finally {
        await cleanup();
    }
});
