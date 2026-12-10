import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../server.js';

async function start({ dataDir, closers }, password, storage) {
  const server = createApp({ dataDir, password, ...storage });
  await new Promise((ready, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ready);
  });
  const close = async () => {
    if (server.listening) await new Promise((done, fail) => server.close(error => error ? fail(error) : done()));
  };
  closers.push(close);
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, close };
}

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'weekly-check-ins-'));
  const closers = [];
  t.after(async () => {
    for (const close of closers) await close();
    await rm(dataDir, { recursive: true, force: true });
  });
  return { dataDir, closers };
}

function save(baseUrl, entry, authorization) {
  const headers = { 'Content-Type': 'application/json' };
  if (authorization) headers.Authorization = authorization;
  return fetch(`${baseUrl}/api/entries`, { headers, method: 'POST', body: JSON.stringify(entry) });
}

function readFromSeparateClient(baseUrl) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(`${baseUrl}/api/entries`, { agent: false }, response => {
      response.setEncoding('utf8');
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve(JSON.parse(body)));
      response.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

const entry = {
  id: randomUUID(),
  name: 'Jordan Lee',
  department: 'Research',
  week: '2026-12-09',
  accomplishments: 'Completed the "review",\nincluding the prototype.',
  goals: 'Compare two workflows.',
  blockers: '=2+2',
  tools: [
    { name: 'Notebook', description: 'Tested a new research tool.', link: 'https://example.com/tool', rating: 5 },
    { name: 'Summarizer', description: 'Compared meeting notes.', link: '', rating: 3 },
  ],
};

test('independent clients share persisted check-ins and can export them after a restart', async t => {
  const setup = await fixture(t);
  const first = await start(setup);
  const page = await fetch(first.baseUrl);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Weekly Check-ins/);
  const response = await save(first.baseUrl, entry);
  assert.equal(response.status, 201);
  const { entry: saved } = await response.json();
  assert.equal(saved.week, '2026-12-07');
  assert.deepEqual(saved.tools, entry.tools);

  const secondEntry = { ...entry, id: randomUUID(), name: 'Riley Chen', tools: [], blockers: '' };
  assert.equal((await save(first.baseUrl, secondEntry)).status, 201);
  assert.equal((await save(first.baseUrl, entry)).status, 200);
  assert.equal((await save(first.baseUrl, { ...entry, goals: 'Different goals' })).status, 409);

  const beforeRestart = await readFromSeparateClient(first.baseUrl);
  assert.equal(beforeRestart.entries.length, 2);
  assert.deepEqual(beforeRestart.entries.find(row => row.id === saved.id), saved);
  await first.close();

  const restarted = await start(setup);
  const afterRestart = await readFromSeparateClient(restarted.baseUrl);
  assert.deepEqual(afterRestart, beforeRestart);
  const exported = await fetch(`${restarted.baseUrl}/api/export.csv`);
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-disposition'), /attachment/);
  const csv = await exported.text();
  assert.equal(csv.split(entry.id).length - 1, 2);
  assert.equal(csv.split(secondEntry.id).length - 1, 1);
  assert.ok(csv.includes('"Completed the ""review"",\nincluding the prototype."'));
  assert.ok(csv.includes("\"'=2+2\""));
  assert.match(csv, /"Notebook","Tested a new research tool\.","https:\/\/example.com\/tool","5"/);
});

test('invalid data is rejected and the optional password protects every entry point', async t => {
  const { baseUrl } = await start(await fixture(t), 'test-password');
  const authorization = `Basic ${Buffer.from('team:test-password').toString('base64')}`;
  for (const path of ['/', '/api/entries', '/api/export.csv']) {
    assert.equal((await fetch(baseUrl + path)).status, 401);
  }
  assert.equal((await save(baseUrl, entry)).status, 401);
  for (const invalid of [
    { ...entry, name: '   ' },
    { ...entry, week: '2026-02-30' },
    { ...entry, tools: [{ ...entry.tools[0], rating: 6 }] },
    { ...entry, tools: [{ ...entry.tools[0], link: 'file:///test' }] },
  ]) {
    const response = await save(baseUrl, invalid, authorization);
    assert.equal(response.status, 400);
    assert.ok((await response.json()).error);
  }
  const response = await fetch(`${baseUrl}/api/entries`, { headers: { authorization } });
  assert.deepEqual(await response.json(), { entries: [] });
  assert.equal((await save(baseUrl, entry, authorization)).status, 201);
});

test('the Supabase backend saves, retries, lists, and exports shared check-ins', async t => {
  const setup = await fixture(t);
  const password = 'app-test-password';
  const secret = 'sb_secret_mock_for_tests';
  const authorization = `Basic ${Buffer.from(`team:${password}`).toString('base64')}`;
  const supabaseUrl = 'https://test-project.supabase.co';
  const timestamp = '2026-12-09T20:05:00.012345+00:00';
  const rows = new Map();

  const storage = {
    supabaseUrl,
    supabaseSecretKey: secret,
    async fetchImpl(url, options) {
      assert.equal(url.origin, supabaseUrl);
      assert.equal(url.pathname, '/rest/v1/weekly_check_ins');
      assert.equal(options.headers.apikey, secret);
      assert.equal(options.headers.Authorization, undefined);
      assert.equal(options.redirect, 'error');
      const params = url.searchParams;
      if (options.method === 'POST') {
        assert.equal(params.get('on_conflict'), 'id');
        assert.equal(options.headers.Prefer, 'resolution=ignore-duplicates,return=representation');
        const incoming = JSON.parse(options.body);
        assert.equal(incoming.week, '2026-12-07');
        assert.equal(incoming.submitted_at, undefined);
        if (rows.has(incoming.id)) return Response.json([], { status: 201 });
        // JSONB can return object keys in a different order from the submitted JSON.
        const tools = incoming.tools.map(({ link, name, description, rating }) => ({ link, name, description, rating }));
        const stored = { ...incoming, tools, submitted_at: timestamp };
        rows.set(incoming.id, stored);
        return Response.json([stored], { status: 201 });
      }

      const id = params.get('id')?.slice(3);
      if (id) return Response.json(rows.has(id) ? [rows.get(id)] : []);
      assert.equal(params.get('order'), 'submitted_at.desc,id.desc');
      assert.equal(params.get('limit'), '100');
      const ordered = [...rows.keys()].sort().reverse();
      const cursor = params.get('or');
      const nextId = cursor ? ordered.find(id => cursor.endsWith(`id.lt.${id}))`)) : undefined;
      if (cursor) assert.equal(cursor, `(submitted_at.lt.${timestamp},and(submitted_at.eq.${timestamp},id.lt.${nextId}))`);
      // Exercise paging even when the API's row limit is lower than the requested page size.
      const next = ordered.find(id => !nextId || id < nextId);
      return Response.json(next ? [rows.get(next)] : []);
    },
  };

  const first = await start(setup, password, storage);
  assert.equal((await save(first.baseUrl, entry)).status, 401);
  const created = await save(first.baseUrl, entry, authorization);
  assert.equal(created.status, 201);
  assert.equal((await created.json()).entry.submittedAt, '2026-12-09T20:05:00.012Z');
  assert.equal((await save(first.baseUrl, entry, authorization)).status, 200);
  assert.equal((await save(first.baseUrl, { ...entry, goals: 'Changed goals' }, authorization)).status, 409);
  const secondEntry = { ...entry, id: randomUUID(), name: 'Morgan Chen', tools: [] };
  assert.equal((await save(first.baseUrl, secondEntry, authorization)).status, 201);
  assert.equal(rows.size, 2);
  await first.close();

  const second = await start(setup, password, storage);
  const headers = { authorization };
  const response = await fetch(`${second.baseUrl}/api/entries`, { headers });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).entries.map(row => row.id), [entry.id, secondEntry.id].sort().reverse());
  const csv = await (await fetch(`${second.baseUrl}/api/export.csv`, { headers })).text();
  assert.equal(csv.split(entry.id).length - 1, 2);
  assert.equal(csv.split(secondEntry.id).length - 1, 1);

  for (const path of ['/', '/app.js']) {
    const source = await (await fetch(second.baseUrl + path, { headers })).text();
    assert.ok(!source.includes(secret));
  }
});

test('misconfigured Supabase deployments fail at startup', () => {
  const supabaseUrl = 'https://test-project.supabase.co';
  assert.throws(() => createApp({ supabaseUrl }), /both SUPABASE_URL and SUPABASE_SECRET_KEY/);
  assert.throws(() => createApp({ supabaseUrl, supabaseSecretKey: 'sb_secret_mock' }), /APP_PASSWORD/);
  assert.throws(() => createApp({ supabaseUrl, supabaseSecretKey: 'sb_publishable_mock', password: 'test' }), /secret API key/);
});
