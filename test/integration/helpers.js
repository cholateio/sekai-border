// test/integration/helpers.js
import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
export const SCHEMA = process.env.SUPABASE_SCHEMA;
if (SCHEMA !== 'test') { console.error('integration tests run only with SUPABASE_SCHEMA=test'); process.exit(2); }
for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY']) if (!process.env[k]) { console.error(`missing ${k}`); process.exit(2); }
export const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { db: { schema: SCHEMA } });
export const anon = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, { db: { schema: SCHEMA } });
export async function truncate() {
    for (const [t, c] of [['sekai_border_top100', 'event_id'], ['sekai_border_forecasts', 'event_id'], ['sekai_border_series', 'event_id'], ['sekai_border_rankings', 'event_id'], ['sekai_border_events', 'id']]) { const { error } = await admin.from(t).delete().gte(c, 0); if (error) throw new Error(error.message); }
    const { error } = await admin.from('sekai_border_model').delete().eq('id', 1); if (error) throw new Error(error.message);
}
export async function insertEvent(over = {}) {
    const row = { id: 182, name: '與你相繫的Heart Beat', start_at: '2026-10-11T07:00:00Z', aggregate_at: '2026-10-19T12:59:59Z', ranking_announce_at: '2026-10-19T13:09:59Z', ...over };
    const { error } = await admin.from('sekai_border_events').insert(row); if (error) throw new Error(error.message); return row;
}
export const RANKS_LE_1000 = [1,2,3,4,5,6,7,8,9,10,20,30,40,50,60,70,80,90,100,200,300,400,500,1000];
export async function insertRows(rows) { for (let i = 0; i < rows.length; i += 1000) { const { error } = await admin.from('sekai_border_rankings').insert(rows.slice(i, i + 1000)); if (error) throw new Error(error.message); } }
export const finalsFor = (chapter, ranks) => ranks.map((rank, i) => ({ chapter, rank, score: 9_000_000 - i * 1000 }));
// Set after 0003 is applied to the test schema: the 2-arg finalize wrapper then purges chapter 0 rank <= 1000 raw rows.
export const PHASE2 = process.env.PHASE2_APPLIED === '1';
// Tests that need phase-1 semantics (raw rows kept after finalize) whatever wrapper is installed call the core directly.
export const finalizePhase1 = (id, finals) => rpc('sekai_border_test_finalize_core', { p_event_id: id, p_finals: finals, p_purge_max_chapter: -1 });
// 5-minute snapshots for ranks over [from, to), optionally skipping a set of whole hours (gaps)
export function snapshots(eventId, chapter, ranks, from, to, { skipHours = [], base = 1000 } = {}) {
    const out = []; for (let t = new Date(from).getTime(), k = 0; t < new Date(to).getTime(); t += 300000, k++) {
        if (skipHours.includes(new Date(t).toISOString().slice(0, 13))) continue;
        for (const rank of ranks) out.push({ event_id: eventId, chapter, rank, score: base * (1 + ranks.indexOf(rank)) + k, taken_at: new Date(t).toISOString(), is_final: false });
    } return out;
}
export async function rpc(name, args) { const r = await admin.rpc(name, args); if (r.error) throw new Error(r.error.message); return r.data; }
