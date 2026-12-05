import {randomBytes} from 'node:crypto';
import {formatMinor} from '../money.js';

const REFERENCE_PATTERN = /^[0-9a-f]{24}$/;

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
}[char]));

export function createDemoGateway(config) {
    const payments = new Map();

    const findPayment = (req) => {
        const reference = req.params.reference;

        return REFERENCE_PATTERN.test(reference) ? [reference, payments.get(reference)] : [reference, undefined];
    };

    return {
        name: 'demo',

        async createPayment({sale, customer}) {
            const reference = randomBytes(12).toString('hex');
            payments.set(reference, {
                status: 'pending',
                number: sale.number,
                totalMinor: sale.totalMinor,
                currency: sale.currency,
                customer,
            });

            return {reference, paymentUrl: `${config.publicUrl}/demo-pay/${reference}`};
        },

        async getPayment(reference) {
            return {status: payments.get(reference)?.status ?? 'pending'};
        },

        routes(app) {
            app.get('/demo-pay/:reference', (req, res) => {
                const [reference, payment] = findPayment(req);
                if (!payment) {
                    res.status(404).type('text').send('Unknown payment link');
                    return;
                }

                res.type('html').send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Demo payment</title>
<link rel="stylesheet" href="/assets/demo-pay.css">
</head>
<body>
<main>
<p class="badge">Demo gateway - no real money moves</p>
<h1>${escapeHtml(formatMinor(payment.totalMinor, payment.currency))}</h1>
<p>Sale #${payment.number} for ${escapeHtml(payment.customer.name)}</p>
${payment.status === 'paid'
    ? '<p class="done">This payment has already been made.</p>'
    : `<form method="post" action="/demo-pay/${reference}"><button type="submit">Pay now</button></form>`}
</main>
</body>
</html>`);
            });

            app.post('/demo-pay/:reference', (req, res) => {
                const [, payment] = findPayment(req);
                if (!payment) {
                    res.status(404).type('text').send('Unknown payment link');
                    return;
                }

                payment.status = 'paid';
                res.redirect(303, '/return?result=success');
            });
        },
    };
}
