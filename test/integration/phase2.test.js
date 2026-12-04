// Runs only after 0003_purge_main_dup.sql.tmpl has been applied to the test schema (PHASE2_APPLIED=1; plan 2026-12-04-phase2-0003 Task 2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { admin, truncate, insertEvent, insertRows, finalsFor, rpc, PHASE2, snapshots } from './helpers.js';
import { ALLOWED_RANKS } from '../../src/constants.js';
const skip = !PHASE2;
const WL_RANKS = ALLOWED_RANKS.filter((r) => r !== 1500 && r !== 2500);
const W = { id: 900, start_at: '2026-10-11T07:00:00Z', aggregate_at: '2026-10-11T12:59:59Z', ranking_announce_at: '2026-10-11T13:09:59Z' };
const count = async (q) => (await q(admin.from('sekai_border_rankings').select('*', { count: 'exact', head: true }))).count;
const raw = (id, chapter, cmp) => count((q) => q.eq('event_id', id).eq('chapter', chapter).eq('is_final', false)[cmp]('rank', 1000));
const finalizedAt = async (id) => (await admin.from('sekai_border_events').select('finalized_at').eq('id', id).single()).data.finalized_at;
test.beforeEach(truncate);

test('A6 after 0003: finalize purges in-window chapter 0 rank <= 1000 raw rows, series equals the pre-finalize recomputation, rank > 1000 compacts as before', { skip }, async () => {
    await insertEvent(W);
    await insertRows([...snapshots(900, 0, ALLOWED_RANKS, '2026-10-11T07:00:00Z', '2026-10-11T13:00:00Z'),
        { event_id: 900, chapter: 0, rank: 1, score: 1, taken_at: '2026-10-11T06:55:00Z', is_final: false }]);   // before W_start: in no bucket
    const expected = await rpc('sekai_border_test_series_rows', { p_event_id: 900, p_chapter: 0 });
    const r = await rpc('sekai_border_finalize', { p_event_id: 900, p_finals: finalsFor(0, ALLOWED_RANKS) });
    assert.equal(r.series_rows, 24); assert.equal(r.purged_snapshots, 24 * 72); assert.equal(r.inserted_finals, 30);
    const left = await admin.from('sekai_border_rankings').select('taken_at').eq('event_id', 900).eq('is_final', false).lte('rank', 1000);
    assert.deepEqual(left.data.map((x) => new Date(x.taken_at).toISOString()), ['2026-10-11T06:55:00.000Z']);
    assert.equal(await raw(900, 0, 'gt'), 6 * 6);   // 6 ranks x 6 hourly buckets (whole window inside the final 24 h)
    assert.equal(await count((q) => q.eq('event_id', 900).eq('is_final', true)), 30);
    const { data: series } = await admin.from('sekai_border_series').select('rank,start_at,scores').eq('event_id', 900).eq('chapter', 0).order('rank');
    assert.deepEqual(series.map((s) => [s.rank, new Date(s.start_at).toISOString(), s.scores]), expected.map((s) => [s.rank, new Date(s.start_at).toISOString(), s.scores]));
});

test('0003 leaves WL chapter raw rows alone (0004 scope)', { skip }, async () => {
    const ch = (n, s, a) => ({ chapter: n, chapter_id: 90000 + n, character_id: 20 + n, start_at: s, aggregate_at: a, ranking_announce_at: new Date(Date.parse(a) + 601000).toISOString() });
    await insertEvent({ ...W, chapters: [ch(1, '2026-10-11T07:00:00Z', '2026-10-11T09:59:59Z'), ch(2, '2026-10-11T10:00:00Z', '2026-10-11T12:59:59Z')] });
    const c1 = snapshots(900, 1, WL_RANKS, '2026-10-11T07:00:00Z', '2026-10-11T10:00:00Z');
    await insertRows([...snapshots(900, 0, ALLOWED_RANKS, '2026-10-11T07:00:00Z', '2026-10-11T13:00:00Z'), ...c1, ...snapshots(900, 2, WL_RANKS, '2026-10-11T10:00:00Z', '2026-10-11T13:00:00Z')]);
    const r = await rpc('sekai_border_finalize', { p_event_id: 900, p_finals: [...finalsFor(0, ALLOWED_RANKS), ...finalsFor(1, WL_RANKS), ...finalsFor(2, WL_RANKS)] });
    assert.equal(r.purged_snapshots, 24 * 72); assert.equal(r.series_rows, 24 * 3);
    assert.equal(await raw(900, 0, 'lte'), 0);
    assert.equal(await raw(900, 1, 'lte'), 24 * 36); assert.equal(await raw(900, 2, 'lte'), 24 * 36);
});

test('guard: a chapter 0 series row that exists before finalization aborts it; nothing changes', { skip }, async () => {
    await insertEvent(W);
    await insertRows(snapshots(900, 0, ALLOWED_RANKS, '2026-10-11T07:00:00Z', '2026-10-11T13:00:00Z'));
    const { error } = await admin.from('sekai_border_series').insert({ event_id: 900, chapter: 0, rank: 1, start_at: '2026-10-11T07:00:00Z', scores: [1, 2, 3, 4, 5, 6] }); if (error) throw new Error(error.message);
    const r = await admin.rpc('sekai_border_finalize', { p_event_id: 900, p_finals: finalsFor(0, ALLOWED_RANKS) });
    assert.match(r.error?.message ?? '', /already has chapter 0 series rows/);
    assert.equal(await raw(900, 0, 'lte'), 24 * 72); assert.equal(await raw(900, 0, 'gt'), 6 * 72);
    assert.equal(await finalizedAt(900), null);
    const { count: s } = await admin.from('sekai_border_series').select('*', { count: 'exact', head: true }).eq('event_id', 900); assert.equal(s, 1);
});

test('guard race: a series row committed by another transaction while finalize runs still aborts it (codex phase-A review)', { skip }, async () => {
    await insertEvent(W);
    await insertRows(snapshots(900, 0, ALLOWED_RANKS, '2026-10-11T07:00:00Z', '2026-10-11T13:00:00Z'));
    const holder = admin.rpc('sekai_border_test_insert_series_and_sleep', { p_event_id: 900, p_seconds: 2.5 }).then((x) => x);   // PostgREST builders are lazy: .then() sends now
    await new Promise((r) => setTimeout(r, 600));
    const r = await admin.rpc('sekai_border_finalize', { p_event_id: 900, p_finals: finalsFor(0, ALLOWED_RANKS) });
    assert.equal((await holder).error, null);
    assert.match(r.error?.message ?? '', /already has chapter 0 series rows/);
    assert.equal(await raw(900, 0, 'lte'), 24 * 72); assert.equal(await finalizedAt(900), null);
});

test('lock order: finalize waits behind a put_series-ordered writer instead of deadlocking with it (codex phase-A r2)', { skip }, async () => {
    await insertEvent(W);
    await insertRows(snapshots(900, 0, ALLOWED_RANKS, '2026-10-11T07:00:00Z', '2026-10-11T13:00:00Z'));
    await rpc('sekai_border_finalize', { p_event_id: 900, p_finals: finalsFor(0, ALLOWED_RANKS) });
    const holder = admin.rpc('sekai_border_test_event_lock_then_series', { p_event_id: 900, p_seconds: 2.5 }).then((x) => x);
    await new Promise((r) => setTimeout(r, 600));
    const again = await admin.rpc('sekai_border_finalize', { p_event_id: 900, p_finals: finalsFor(0, ALLOWED_RANKS) });
    const h = await holder;
    assert.equal(h.error, null, h.error?.message); assert.equal(again.error, null, again.error?.message); assert.equal(again.data.already, true);
});

test('injected series failure still rolls the whole finalize back after 0003', { skip }, async () => {
    await insertEvent(W);
    await insertRows(snapshots(900, 0, ALLOWED_RANKS, '2026-10-11T07:00:00Z', '2026-10-11T13:00:00Z'));
    const bad = await admin.rpc('sekai_border_test_finalize_failing_series', { p_event_id: 900, p_finals: finalsFor(0, ALLOWED_RANKS) });
    assert.match(bad.error?.message ?? '', /injected series failure/);
    assert.equal(await raw(900, 0, 'lte'), 24 * 72); assert.equal(await finalizedAt(900), null);
});

test('finalize on an already finalized event stays a no-op after 0003', { skip }, async () => {
    await insertEvent(W);
    await insertRows(snapshots(900, 0, ALLOWED_RANKS, '2026-10-11T07:00:00Z', '2026-10-11T13:00:00Z'));
    await rpc('sekai_border_finalize', { p_event_id: 900, p_finals: finalsFor(0, ALLOWED_RANKS) });
    const again = await rpc('sekai_border_finalize', { p_event_id: 900, p_finals: finalsFor(0, ALLOWED_RANKS) });
    assert.equal(again.already, true); assert.equal(again.purged_snapshots, 0);
});
