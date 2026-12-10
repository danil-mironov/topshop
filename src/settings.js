// Your address and chosen stores, kept in data/settings.json on this computer only.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_DIR = fileURLToPath(new URL('../data/', import.meta.url));
const FILE = join(DATA_DIR, 'settings.json');

export const DEFAULT_LOCATION = Object.freeze({
  lat: 55.7558,
  lon: 37.6173,
  label: 'Москва, центр',
  city: 'Москва',
  isDefault: true,
});

let current = null;

async function load() {
  try {
    const saved = JSON.parse(await readFile(FILE, 'utf8'));
    return { location: saved.location ?? { ...DEFAULT_LOCATION }, stores: saved.stores ?? {} };
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('Не удалось прочитать data/settings.json, начинаю с настроек по умолчанию:', e.message);
    return { location: { ...DEFAULT_LOCATION }, stores: {} };
  }
}

export async function getSettings() {
  current ??= await load();
  return current;
}

export async function saveSettings() {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.tmp`;
  await writeFile(tmp, JSON.stringify(current, null, 2));
  await rename(tmp, FILE);
}
