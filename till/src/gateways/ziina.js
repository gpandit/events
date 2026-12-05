import {GatewayError} from '../errors.js';

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_ERROR_BODY_LENGTH = 200;

const STATUS_MAP = {
    completed: 'paid',
    failed: 'failed',
    canceled: 'cancelled',
};

export function createZiinaGateway(config, {fetchImpl = fetch} = {}) {
    const {apiToken, baseUrl, testMode} = config.ziina;

    const request = async (method, pathname, body) => {
        let response;
        try {
            response = await fetchImpl(`${baseUrl}/${pathname}`, {
                method,
                headers: {
                    Authorization: `Bearer ${apiToken}`,
                    Accept: 'application/json',
                    ...(body ? {'Content-Type': 'application/json'} : {}),
                },
                body: body ? JSON.stringify(body) : undefined,
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });
        } catch (error) {
            throw new GatewayError(`Could not reach Ziina: ${error.message}`);
        }

        const text = await response.text();
        if (!response.ok) {
            throw new GatewayError(`Ziina responded ${response.status}: ${text.slice(0, MAX_ERROR_BODY_LENGTH)}`);
        }

        try {
            return JSON.parse(text);
        } catch {
            throw new GatewayError('Ziina returned a response that is not JSON');
        }
    };

    return {
        name: 'ziina',

        async createPayment({sale, description, expiresAt}) {
            const intent = await request('POST', 'payment_intent', {
                amount: sale.totalMinor,
                currency_code: sale.currency,
                message: description,
                success_url: `${config.publicUrl}/return?result=success`,
                cancel_url: `${config.publicUrl}/return?result=cancelled`,
                failure_url: `${config.publicUrl}/return?result=failed`,
                test: testMode,
                expiry: String(expiresAt.getTime()),
            });

            if (typeof intent?.id !== 'string' || !isHttpsUrl(intent.redirect_url)) {
                throw new GatewayError('Ziina response is missing the payment id or link');
            }

            return {reference: intent.id, paymentUrl: intent.redirect_url};
        },

        async getPayment(reference) {
            const intent = await request('GET', `payment_intent/${encodeURIComponent(reference)}`);

            return {status: STATUS_MAP[intent?.status] ?? 'pending'};
        },
    };
}

function isHttpsUrl(value) {
    if (typeof value !== 'string') {
        return false;
    }
    try {
        return new URL(value).protocol === 'https:';
    } catch {
        return false;
    }
}
