import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import path from 'node:path';

export class SaleStore {
    constructor(file) {
        this.file = file;
        this.sales = new Map();
        this.lastNumber = 0;
        this.pending = Promise.resolve();
    }

    static async open(directory) {
        await mkdir(directory, {recursive: true});
        const store = new SaleStore(path.join(directory, 'sales.json'));
        await store.load();

        return store;
    }

    async load() {
        let text;
        try {
            text = await readFile(this.file, 'utf8');
        } catch (error) {
            if (error.code === 'ENOENT') {
                return;
            }
            throw error;
        }

        const data = JSON.parse(text);
        this.lastNumber = data.lastNumber ?? 0;
        for (const sale of data.sales ?? []) {
            this.sales.set(sale.id, sale);
        }
    }

    nextNumber() {
        this.lastNumber += 1;

        return this.lastNumber;
    }

    get(id) {
        return this.sales.get(id) ?? null;
    }

    list(predicate) {
        return [...this.sales.values()].filter(predicate);
    }

    save(sale) {
        this.sales.set(sale.id, sale);
        this.pending = this.pending.catch(() => {}).then(() => this.write());

        return this.pending;
    }

    async write() {
        const temporary = `${this.file}.tmp`;
        const body = JSON.stringify({lastNumber: this.lastNumber, sales: [...this.sales.values()]});
        await writeFile(temporary, body, 'utf8');
        await rename(temporary, this.file);
    }
}
