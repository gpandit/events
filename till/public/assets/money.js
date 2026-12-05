export function formatMoney(minor, currency) {
    return new Intl.NumberFormat('en', {style: 'currency', currency}).format(minor / 100);
}
