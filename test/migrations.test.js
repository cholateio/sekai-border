import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// 2026-10-17 receipt: a JS String.replace insertion turned `$$` into `$` in 0002 and the committed template stopped parsing.
// Tagged quotes ($do$, $fn$) are allowed for nesting (0003); every tag must still occur an even number of times.
test('migration templates: every dollar quote is a $$ or $tag$ pair (no lone $)', () => {
    const dir = new URL('../supabase/migrations/', import.meta.url);
    const TAG = /\$[A-Za-z_]*\$/g;
    for (const f of readdirSync(dir).filter((n) => /^000[2-9].*\.sql\.tmpl$/.test(n) || n === 'test_only_helpers.sql')) {
        const text = readFileSync(new URL(f, dir), 'utf8');
        const lone = text.split('\n').map((l, i) => [i + 1, l.replace(TAG, '')]).filter(([, l]) => l.includes('$'));
        assert.deepEqual(lone.map(([n]) => n), [], f);
        const tags = {}; for (const t of text.match(TAG) ?? []) tags[t] = (tags[t] ?? 0) + 1;
        assert.deepEqual(Object.entries(tags).filter(([, n]) => n % 2), [], f);
    }
});

test('0006 drops legacy objects only in public: the schema guard precedes every drop', () => {
    const text = readFileSync(new URL('../supabase/migrations/0006_drop_legacy.sql.tmpl', import.meta.url), 'utf8');
    const guard = text.indexOf("if '{{schema}}' <> 'public' or '{{legacy_schema}}' <> 'public' then raise exception");
    assert.ok(guard > text.indexOf('\nbegin\n') && guard < text.indexOf('    drop '));
});
