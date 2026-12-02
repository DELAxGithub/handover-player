import test from 'node:test';
import assert from 'node:assert/strict';
import { ZODIAC_ANIMALS, getOrCreateAnonName } from './userColor.js';

const createMemoryStorage = (initial = {}) => {
    const store = new Map(Object.entries(initial));
    return {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => store.set(key, String(value)),
    };
};

test('getOrCreateAnonName generates an Anonymous zodiac name and persists it', () => {
    const storage = createMemoryStorage();
    const first = getOrCreateAnonName(storage);
    assert.match(first, /^Anonymous [A-Za-z]+$/);
    const animal = first.replace(/^Anonymous /, '');
    assert.ok(ZODIAC_ANIMALS.includes(animal));

    const second = getOrCreateAnonName(storage);
    assert.equal(second, first);
});

test('getOrCreateAnonName reuses an existing stored name', () => {
    const storage = createMemoryStorage({ handover_anon_name: 'Anonymous Dragon' });
    assert.equal(getOrCreateAnonName(storage), 'Anonymous Dragon');
});

test('getOrCreateAnonName works without throwing when storage is null or throws', () => {
    const fromNull = getOrCreateAnonName(null);
    assert.ok(ZODIAC_ANIMALS.includes(fromNull.replace(/^Anonymous /, '')));

    const throwingStorage = {
        getItem: () => { throw new Error('blocked'); },
        setItem: () => { throw new Error('blocked'); },
    };
    const fromThrowing = getOrCreateAnonName(throwingStorage);
    assert.ok(ZODIAC_ANIMALS.includes(fromThrowing.replace(/^Anonymous /, '')));
});
