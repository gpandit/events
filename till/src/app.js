import express from 'express';
import {fileURLToPath} from 'node:url';
import {createAuth} from './auth.js';
import {SLOT_COUNT} from './catalogue.js';
import {HttpError} from './errors.js';
import {qrDataUrl} from './qr.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

const SECURITY_HEADERS = {
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
};

export async function presentSale(sale, {withQr = false} = {}) {
    const open = sale.status === 'pending';

    return {
        id: sale.id,
        number: sale.number,
        status: sale.status,
        lines: sale.lines,
        totalMinor: sale.totalMinor,
        currency: sale.currency,
        createdAt: sale.createdAt,
        expiresAt: sale.expiresAt,
        qr: open && withQr ? await qrDataUrl(sale.paymentUrl) : null,
    };
}

export function createApp({config, catalogue, sales, gateway, now = Date.now}) {
    const app = express();
    const auth = createAuth(config, now);

    app.disable('x-powered-by');
    app.set('trust proxy', config.trustProxy);

    app.use((req, res, next) => {
        res.set(SECURITY_HEADERS);
        next();
    });

    app.get('/healthz', (req, res) => {
        res.json({status: 'ok'});
    });

    app.use('/assets', express.static(`${PUBLIC_DIR}/assets`, {setHeaders: (res) => res.set('Cache-Control', 'no-cache')}));

    const sendPage = (name) => (req, res) => {
        res.set('Cache-Control', 'no-store').sendFile(`${name}.html`, {root: PUBLIC_DIR});
    };

    const requirePageAuth = (req, res, next) => {
        if (auth.isAuthenticated(req)) {
            next();
            return;
        }
        res.redirect(303, '/login');
    };

    const requireApiAuth = (req, res, next) => {
        if (!auth.isAuthenticated(req)) {
            throw new HttpError(401, 'Sign in required');
        }
        next();
    };

    app.get('/login', sendPage('login'));
    app.get('/return', sendPage('return'));
    app.get('/', requirePageAuth, sendPage('till'));
    app.get('/display', requirePageAuth, sendPage('display'));

    const json = express.json({limit: '16kb'});

    app.post('/api/login', json, (req, res) => {
        if (auth.isLocked(req.ip)) {
            throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
        }
        if (!auth.verifyPin(req.body?.pin)) {
            auth.recordFailure(req.ip);
            throw new HttpError(401, 'Incorrect PIN');
        }

        auth.clearFailures(req.ip);
        auth.issueSession(res);
        res.json({ok: true});
    });

    app.post('/api/logout', (req, res) => {
        auth.clearSession(res);
        res.json({ok: true});
    });

    app.get('/api/config', requireApiAuth, (req, res) => {
        res.json({
            businessName: config.businessName,
            currency: config.currency,
            slotCount: SLOT_COUNT,
            tiles: catalogue.map(({id, name, priceMinor, image, color}) => ({id, name, priceMinor, image, color})),
        });
    });

    app.post('/api/sales', requireApiAuth, json, async (req, res) => {
        const sale = await sales.create({requestId: req.body?.requestId, items: req.body?.items});
        res.status(201).json(await presentSale(sale, {withQr: true}));
    });

    app.get('/api/sales', requireApiAuth, async (req, res) => {
        const {date, sales: list, paidCount, paidTotalMinor} = sales.list(req.query.date);

        res.json({
            date,
            currency: config.currency,
            paidCount,
            paidTotalMinor,
            sales: await Promise.all(list.map((sale) => presentSale(sale))),
        });
    });

    app.get('/api/active-sale', requireApiAuth, async (req, res) => {
        const sale = await sales.active();
        res.json({sale: sale ? await presentSale(sale, {withQr: true}) : null});
    });

    app.get('/api/sales/:id', requireApiAuth, async (req, res) => {
        res.json(await presentSale(await sales.get(req.params.id)));
    });

    app.post('/api/sales/:id/cancel', requireApiAuth, async (req, res) => {
        res.json(await presentSale(await sales.cancel(req.params.id)));
    });

    gateway.routes?.(app);

    app.use('/api', (req, res) => {
        res.status(404).json({message: 'Not found'});
    });

    app.use((req, res) => {
        res.status(404).type('text').send('Not found');
    });

    app.use((error, req, res, next) => {
        if (res.headersSent) {
            next(error);
            return;
        }
        if (error instanceof HttpError) {
            res.status(error.status).json({message: error.message});
            return;
        }
        if (error.type?.startsWith('entity.')) {
            res.status(error.status ?? 400).json({message: 'Invalid request body'});
            return;
        }

        console.error(error);
        res.status(500).json({message: 'Something went wrong'});
    });

    return app;
}
