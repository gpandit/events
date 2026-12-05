import {createApp} from './src/app.js';
import {loadCatalogue} from './src/catalogue.js';
import {loadConfig} from './src/config.js';
import {ConfigError} from './src/errors.js';
import {createGateway} from './src/gateways/index.js';
import {SaleService} from './src/sales.js';
import {SaleStore} from './src/store.js';

const RECONCILE_INTERVAL_MS = 15_000;

let config;
let catalogue;
try {
    config = loadConfig();
    catalogue = await loadCatalogue(config.productsFile);
} catch (error) {
    if (error instanceof ConfigError) {
        console.error(`Configuration problem: ${error.message}`);
        process.exit(1);
    }
    throw error;
}

const store = await SaleStore.open(config.dataDir);
const gateway = createGateway(config);
const sales = new SaleService({store, catalogue, gateway, config});
const app = createApp({config, catalogue, sales, gateway});

const server = app.listen(config.port, () => {
    console.log(`Till listening on port ${config.port} (gateway: ${gateway.name}, ${catalogue.length} products)`);
});

const reconciler = setInterval(() => {
    sales.reconcile().catch((error) => console.error(`Reconcile failed: ${error.message}`));
}, RECONCILE_INTERVAL_MS);
reconciler.unref();

const shutdown = () => {
    clearInterval(reconciler);
    server.close(async () => {
        await store.pending.catch(() => {});
        process.exit(0);
    });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
