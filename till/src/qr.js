import QRCode from 'qrcode';

const MAX_CACHED = 64;
const cache = new Map();

export async function qrDataUrl(text) {
    const cached = cache.get(text);
    if (cached) {
        return cached;
    }

    const svg = await QRCode.toString(text, {type: 'svg', errorCorrectionLevel: 'M', margin: 2});
    const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

    if (cache.size >= MAX_CACHED) {
        cache.delete(cache.keys().next().value);
    }
    cache.set(text, dataUrl);

    return dataUrl;
}
