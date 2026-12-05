// test/integration/top100.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { admin, anon, truncate, insertEvent } from './helpers.js';
import { makeDb } from '../../src/db.js';
const T = (s) => new Date(s);
const players = (n, base) => Array.from({ length: n }, (_, i) => ({ rank: i + 1, score: base - i, speed: 1000 + i, name: `p${i + 1}` }));
test.beforeEach(truncate);

test('putTop100: stays one row across rounds, newest slot wins, an older slot never overwrites', async () => {
    const db = makeDb(admin); const e = await insertEvent();
    assert.equal(await db.putTop100(e.id, T('2026-10-15T00:00:00Z'), players(100, 9000)), true);
    assert.equal(await db.putTop100(e.id, T('2026-10-15T00:05:00Z'), players(100, 9500)), true);
    assert.equal(await db.putTop100(e.id, T('2026-10-15T00:00:00Z'), players(100, 1)), false);
    assert.equal(await db.putTop100(e.id, T('2026-10-15T00:05:00Z'), players(100, 2)), false);
    const { data, error } = await admin.from('sekai_border_top100').select('id,event_id,taken_at,players'); assert.equal(error, null);
    assert.equal(data.length, 1); assert.equal(new Date(data[0].taken_at).toISOString(), '2026-10-15T00:05:00.000Z');
    assert.equal(data[0].players.length, 100); assert.deepEqual(data[0].players[0], { rank: 1, score: 9500, speed: 1000, name: 'p1' });
});
test('sekai_border_top100: id must be 1, players must be an array of at most 100', async () => {
    const e = await insertEvent(); const row = { event_id: e.id, taken_at: '2026-10-15T00:00:00Z' };
    assert.ok((await admin.from('sekai_border_top100').insert({ id: 2, ...row, players: [] })).error);
    assert.ok((await admin.from('sekai_border_top100').insert({ id: 1, ...row, players: {} })).error);
    assert.ok((await admin.from('sekai_border_top100').insert({ id: 1, ...row, players: players(101, 9000) })).error);
});
test('sekai_border_top100: anon can neither read nor write', async () => {
    const db = makeDb(admin); const e = await insertEvent(); await db.putTop100(e.id, T('2026-10-15T00:00:00Z'), players(3, 9000));
    const read = await anon.from('sekai_border_top100').select('id'); assert.ok(read.error || read.data.length === 0, JSON.stringify(read));
    assert.ok(read.error, 'anon select must be denied, not merely filtered');
    assert.ok((await anon.from('sekai_border_top100').insert({ id: 1, event_id: e.id, taken_at: '2026-10-16T00:00:00Z', players: [] })).error);
    assert.ok((await anon.from('sekai_border_top100').update({ players: [] }).eq('id', 1)).error);
    assert.ok((await anon.from('sekai_border_top100').delete().eq('id', 1)).error);
    assert.equal((await admin.from('sekai_border_top100').select('id')).data.length, 1);
});
