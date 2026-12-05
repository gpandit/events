import crypto from 'node:crypto';

export const SESSION_COOKIE = 'till_session';

const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

const sha256 = (value) => crypto.createHash('sha256').update(value).digest();

export function createAuth(config, now = Date.now) {
    const pinDigest = sha256(config.pin);
    const failures = new Map();
    const secureCookie = config.publicUrl.startsWith('https://');

    const sign = (payload) => crypto.createHmac('sha256', config.sessionSecret).update(payload).digest('hex');

    const readCookie = (req) => {
        const header = req.headers.cookie;
        if (!header) {
            return null;
        }
        for (const part of header.split(';')) {
            const separator = part.indexOf('=');
            if (separator !== -1 && part.slice(0, separator).trim() === SESSION_COOKIE) {
                return part.slice(separator + 1).trim();
            }
        }
        return null;
    };

    const activeFailures = (ip) => {
        const entry = failures.get(ip);
        if (entry && now() - entry.firstAt > FAILURE_WINDOW_MS) {
            failures.delete(ip);
            return null;
        }
        return entry ?? null;
    };

    return {
        verifyPin(pin) {
            return typeof pin === 'string' && crypto.timingSafeEqual(sha256(pin), pinDigest);
        },

        issueSession(res) {
            const expires = String(now() + SESSION_MS);
            res.cookie(SESSION_COOKIE, `${expires}.${sign(expires)}`, {
                httpOnly: true,
                sameSite: 'strict',
                secure: secureCookie,
                maxAge: SESSION_MS,
                path: '/',
            });
        },

        clearSession(res) {
            res.clearCookie(SESSION_COOKIE, {path: '/'});
        },

        isAuthenticated(req) {
            const value = readCookie(req);
            if (!value) {
                return false;
            }
            const [expires, signature, ...rest] = value.split('.');
            if (rest.length > 0 || !/^\d+$/.test(expires ?? '') || !signature || Number(expires) <= now()) {
                return false;
            }
            const expected = Buffer.from(sign(expires));
            const received = Buffer.from(signature);

            return expected.length === received.length && crypto.timingSafeEqual(expected, received);
        },

        isLocked(ip) {
            return (activeFailures(ip)?.count ?? 0) >= MAX_FAILURES;
        },

        recordFailure(ip) {
            const entry = activeFailures(ip);
            if (entry) {
                entry.count += 1;
                return;
            }
            failures.set(ip, {count: 1, firstAt: now()});
        },

        clearFailures(ip) {
            failures.delete(ip);
        },
    };
}
