import {ConfigError} from './errors.js';

const GATEWAYS = ['demo', 'ziina'];
const MIN_SECRET_LENGTH = 32;

export function loadConfig(env = process.env) {
    const required = (name) => {
        const value = env[name]?.trim();
        if (!value) {
            throw new ConfigError(`${name} is required`);
        }
        return value;
    };

    const integer = (name, fallback, min, max) => {
        const raw = env[name]?.trim();
        if (!raw) {
            return fallback;
        }
        const value = Number(raw);
        if (!Number.isInteger(value) || value < min || value > max) {
            throw new ConfigError(`${name} must be a whole number between ${min} and ${max}`);
        }
        return value;
    };

    const flag = (name) => {
        const raw = env[name]?.trim().toLowerCase();
        if (!raw || raw === 'false') {
            return false;
        }
        if (raw === 'true') {
            return true;
        }
        throw new ConfigError(`${name} must be exactly "true" or "false"`);
    };

    const sessionSecret = required('TILL_SESSION_SECRET');
    if (sessionSecret.length < MIN_SECRET_LENGTH) {
        throw new ConfigError(`TILL_SESSION_SECRET must be at least ${MIN_SECRET_LENGTH} characters (try: openssl rand -hex 32)`);
    }

    const gateway = required('TILL_GATEWAY').toLowerCase();
    if (!GATEWAYS.includes(gateway)) {
        throw new ConfigError(`TILL_GATEWAY must be one of: ${GATEWAYS.join(', ')}`);
    }

    const publicUrl = required('TILL_PUBLIC_URL').replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/.test(publicUrl)) {
        throw new ConfigError('TILL_PUBLIC_URL must start with http:// or https://');
    }

    const currency = (env.TILL_CURRENCY?.trim() || 'AED').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
        throw new ConfigError('TILL_CURRENCY must be a 3-letter currency code');
    }

    const timezone = env.TILL_TIMEZONE?.trim() || 'Asia/Dubai';
    try {
        new Intl.DateTimeFormat('en-CA', {timeZone: timezone});
    } catch {
        throw new ConfigError(`TILL_TIMEZONE "${timezone}" is not a valid time zone`);
    }

    return Object.freeze({
        port: integer('PORT', 3000, 1, 65535),
        pin: required('TILL_PIN'),
        businessName: env.TILL_BUSINESS_NAME?.trim() || 'Till',
        sessionSecret,
        gateway,
        publicUrl,
        currency,
        timezone,
        trustProxy: integer('TILL_TRUST_PROXY', 0, 0, 10),
        dataDir: env.TILL_DATA_DIR?.trim() || './data',
        productsFile: env.TILL_PRODUCTS_FILE?.trim() || './products.json',
        paymentExpiryMinutes: integer('TILL_PAYMENT_EXPIRY_MINUTES', 10, 2, 120),
        customer: Object.freeze({
            name: env.TILL_CUSTOMER_NAME?.trim() || 'Walk-in customer',
            email: env.TILL_CUSTOMER_EMAIL?.trim() || null,
            phone: env.TILL_CUSTOMER_PHONE?.trim() || null,
        }),
        ziina: gateway === 'ziina'
            ? Object.freeze({
                apiToken: required('ZIINA_API_TOKEN'),
                testMode: flag('ZIINA_TEST_MODE'),
                baseUrl: 'https://api-v2.ziina.com/api',
            })
            : null,
    });
}
