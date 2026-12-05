import {readFile} from 'node:fs/promises';
import {ConfigError} from './errors.js';
import {toMinorUnits} from './money.js';

export const SLOT_COUNT = 16;

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,29}$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const MAX_NAME_LENGTH = 40;

export function parseCatalogue(data) {
    if (!Array.isArray(data?.tiles) || data.tiles.length === 0) {
        throw new ConfigError('Products file must contain a non-empty "tiles" list');
    }

    if (data.tiles.length > SLOT_COUNT) {
        throw new ConfigError(`Products file has ${data.tiles.length} tiles but the till has ${SLOT_COUNT} slots`);
    }

    const seen = new Set();

    return data.tiles.map((tile, index) => {
        const label = `Tile ${index + 1}`;

        if (typeof tile?.id !== 'string' || !ID_PATTERN.test(tile.id)) {
            throw new ConfigError(`${label}: "id" must be lowercase letters, numbers and dashes (max 30)`);
        }
        if (seen.has(tile.id)) {
            throw new ConfigError(`${label}: duplicate id "${tile.id}"`);
        }
        seen.add(tile.id);

        if (typeof tile.name !== 'string' || tile.name.trim() === '' || tile.name.length > MAX_NAME_LENGTH) {
            throw new ConfigError(`${label}: "name" must be 1-${MAX_NAME_LENGTH} characters`);
        }

        const priceMinor = toMinorUnits(tile.price);
        if (priceMinor === null) {
            throw new ConfigError(`${label}: "price" must be a positive number with at most 2 decimal places`);
        }

        if (tile.image != null && !isValidImage(tile.image)) {
            throw new ConfigError(`${label}: "image" must be a path starting with / or an https:// URL`);
        }

        if (tile.color != null && !COLOR_PATTERN.test(tile.color)) {
            throw new ConfigError(`${label}: "color" must look like #1a2b3c`);
        }

        return Object.freeze({
            id: tile.id,
            name: tile.name.trim(),
            priceMinor,
            image: tile.image ?? null,
            color: tile.color ?? null,
        });
    });
}

export async function loadCatalogue(file) {
    let text;
    try {
        text = await readFile(file, 'utf8');
    } catch {
        throw new ConfigError(`Cannot read products file: ${file}`);
    }

    let data;
    try {
        data = JSON.parse(text);
    } catch (error) {
        throw new ConfigError(`Products file is not valid JSON: ${error.message}`);
    }

    return parseCatalogue(data);
}

function isValidImage(image) {
    if (typeof image !== 'string') {
        return false;
    }
    if (image.startsWith('https://')) {
        return !/\s/.test(image);
    }

    return image.startsWith('/') && !image.startsWith('//') && !image.includes('..') && !/\s/.test(image);
}
