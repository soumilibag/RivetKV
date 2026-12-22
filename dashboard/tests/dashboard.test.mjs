import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const data = read('public/replay.json');
const vite = await createServer({
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, watch: null },
  define: {
    __RIVET_NODES__: JSON.stringify(
      [1, 2, 3].map((id) => ({ id, name: 'node' + id, basePath: '/rivet/node/' + id })),
    ),
  },
});
after(() => vite.close());
const { snapshots, replayResponse } = await vite.ssrLoadModule('/src/api/recording.ts');
const { buildGroupViews, detectEvents } = await vite.ssrLoadModule('/src/features/telemetry/derive.ts');
const { parseRun } = await vite.ssrLoadModule('/src/api/benchmark.ts');
const base = '/rivet/node/';
const frames = snapshots(data);
test('recording contains observed election, quorum loss and convergence', () => {
  const groups = frames.map((frame) => buildGroupViews(frame)[0]);
  assert.equal(groups[0].state, 'available');
  assert.ok(groups.some((g) => g.state === 'available' && g.leaderNode !== groups[0].leaderNode));
  assert.ok(groups.some((g) => g.state === 'unavailable'));
  const events = frames.flatMap((f, i) => detectEvents(frames[i - 1] ?? null, f));
  assert.ok(events.some((e) => e.title.includes('lost quorum')));
  const end = groups.at(-1);
  assert.equal(end.state, 'available');
  assert.equal(end.members.length, 3);
  assert.ok(end.members.every((m) => m.applied === end.members[0].commit));
  assert.ok(frames.at(-1).nodes.every((n) => n.healthOk && n.metrics));
});
test('replay refuses writes and controller access before fetching data', async (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network call'));
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH'])
    assert.equal((await replayResponse(base + 1, '/v1/kv/YQ', method)).status, 404);
  assert.equal((await replayResponse('/rivet/lab', '/v1/lab/state', 'GET')).status, 404);
});
test('recorded scan respects byte bounds, exact lookup and trace ownership', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, '/replay.json');
    return Response.json(data);
  });
  const get = (path, node = 1) => replayResponse(base + node, path, 'GET');
  const { rows } = data;
  assert.deepEqual(
    await (await get('/v1/scan?start=' + rows[1].key + '&end=' + rows[4].key)).json(),
    rows.slice(1, 4),
  );
  assert.deepEqual(await (await get('/v1/scan?limit=2')).json(), rows.slice(0, 2));
  assert.deepEqual(
    Buffer.from(await (await get('/v1/kv/' + rows[0].key)).arrayBuffer()),
    Buffer.from(rows[0].value, 'base64url'),
  );
  const trace = data.traces.find((t) => t.httpStatus === 503);
  assert.ok(trace?.events.length);
  const path = '/v1/traces/' + trace.requestId;
  assert.deepEqual(await (await get(path, trace.node)).json(), trace);
  assert.equal((await get(path, (trace.node % 3) + 1)).status, 404);
});
test('benchmark imports reject invalid measurements and unknown schemas', () => {
  for (const name of ['standalone', 'replicated']) {
    const run = parseRun(read('src/data/' + name + '.json'));
    assert.throws(() => parseRun({ ...run, schema: 'other' }));
    assert.throws(() => parseRun({ ...run, workloads: [] }));
    run.workloads[0].latency.p99Ns = -1;
    assert.throws(() => parseRun(run));
  }
});

test('site benchmark snapshot matches the checked-in experiment', () => {
  const csv = (path) => readFileSync(path, 'utf8').trim().replaceAll('\r', '');
  const samples = csv('src/site/samples.csv');
  assert.equal(samples, csv('../docs/measurements/samples.csv'));
  const rows = samples
    .split('\n')
    .slice(1)
    .map((line) => line.split(','));
  assert.equal(rows.length, 120);
  assert.equal(
    rows.reduce((total, row) => total + Number(row[8]), 0),
    186476,
  );
  assert.equal(
    rows.reduce((total, row) => total + Number(row[9]), 0),
    0,
  );
  const recovery = JSON.parse(csv('../docs/measurements/failover.jsonl').split('\n').at(-1));
  assert.deepEqual(
    [recovery.uniqueWrites, recovery.histories, Math.round(recovery.medianMs)],
    [1440, 15, 679],
  );
});
