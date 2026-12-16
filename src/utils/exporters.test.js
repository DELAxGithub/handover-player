import test from 'node:test';
import assert from 'node:assert/strict';
import { exportFolderCSV, exportFolderMarkdown, sanitizeFilename } from './exporters.js';

const episodes = [
    { id: 'ep1', title: 'JAL_EP01_r09' },
    { id: 'ep2', title: 'JAL_EP02_r09' },
    { id: 'ep3', title: 'JAL_EP03_r09' },
];

const commentsByProject = {
    ep1: [
        { id: 'c1', ptime: 25, user_name: 'Tanaka', text: 'テロップを少し右へ', created_at: '2026-12-14T10:00:00Z' },
        { id: 'c2', ptime: 72.4, user_name: '', text: '音量 "BGM" 下げめ', created_at: '2026-12-14T10:05:00Z' },
    ],
    ep3: [
        { id: 'c3', ptime: 5, user_name: 'Sato', text: '1行目\n2行目', created_at: '2026-12-15T09:00:00Z' },
    ],
};

test('exportFolderCSV includes BOM, skips empty episodes, and escapes quotes', () => {
    const csv = exportFolderCSV('雲上書斎 r09', episodes, commentsByProject);
    assert.ok(csv.startsWith('\uFEFFEpisode #,Episode Title,Time,Author,Comment,Created At'));
    assert.ok(csv.includes('"#1","JAL_EP01_r09","0:25","Tanaka","テロップを少し右へ"'));
    assert.ok(csv.includes('"#1","JAL_EP01_r09","1:12","Anonymous","音量 ""BGM"" 下げめ"'));
    assert.ok(csv.includes('"#3","JAL_EP03_r09","0:05","Sato"'));
    assert.ok(!csv.includes('JAL_EP02_r09'));
});

test('exportFolderMarkdown groups comments by episode and flattens line breaks', () => {
    const md = exportFolderMarkdown('雲上書斎 r09', episodes, commentsByProject);
    assert.ok(md.includes('# 雲上書斎 r09 — Comments (3)'));
    assert.ok(md.includes('## #1 JAL_EP01_r09 (2)'));
    assert.ok(md.includes('- **0:25** (Tanaka): テロップを少し右へ'));
    assert.ok(md.includes('## #3 JAL_EP03_r09 (1)'));
    assert.ok(md.includes('- **0:05** (Sato): 1行目 / 2行目'));
    assert.ok(!md.includes('JAL_EP02_r09'));
});

test('sanitizeFilename replaces unsafe characters', () => {
    assert.equal(sanitizeFilename('JAL / r09: test?'), 'JAL _ r09_ test_');
});
