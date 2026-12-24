import assert from 'node:assert/strict';
import test from 'node:test';
import { secToTimecode } from './timecode.js';

// Reference: count every frame label for 61 minutes, skipping the labels drop-frame omits.
function firstMismatch(fps, drop) {
    const base = Math.round(fps);
    const dropped = drop ? base / 15 : 0; // 2 labels at 29.97, 4 at 59.94
    const sep = drop ? ';' : ':';
    let n = 0;
    for (let min = 0; min <= 60; min++) {
        for (let label = min % 10 ? dropped : 0; label < base * 60; label++, n++) {
            const expected = [Math.floor(min / 60), min % 60, Math.floor(label / base), label % base]
                .map(v => String(v).padStart(2, '0')).join(sep);
            const actual = secToTimecode(n / fps, fps, drop);
            if (actual !== expected) return `frame ${n}: got ${actual}, expected ${expected}`;
        }
    }
    return null;
}

for (const [fps, drop] of [[23.976, false], [24, false], [25, false], [29.97, false], [30, false], [60, false], [29.97, true], [59.94, true]]) {
    test(`every frame label is right at ${fps} ${drop ? 'DF' : 'NDF'}`, () => {
        assert.equal(firstMismatch(fps, drop), null);
    });
}

test('drop-frame is ignored for rates that have none', () => {
    assert.equal(secToTimecode(60, 24, true), '00:01:00:00');
});
