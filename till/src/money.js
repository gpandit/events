export function toMinorUnits(amount) {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
        return null;
    }

    const minor = Math.round(amount * 100);

    return Math.abs(minor / 100 - amount) < 1e-9 ? minor : null;
}

export function formatMinor(minor, currency) {
    return `${(minor / 100).toFixed(2)} ${currency}`;
}
