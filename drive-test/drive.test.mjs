import test from 'node:test';
import assert from 'node:assert/strict';
import { Drive, GuardError, DriveError, fileIdFrom, runChecks } from './drive.mjs';

// Fake Drive. `visible: false` = a file the app was never given (404, not listed).
function fakeDrive({ leak = false } = {}) {
  const db = new Map([
    ['mydrive', { id: 'mydrive', name: 'My Drive', hidden: true, visible: false }],
    ['private-file-1', { id: 'private-file-1', name: 'Tax', parents: ['mydrive'], text: 'secret', visible: leak }]]);
  let n = 0; const calls = [];
  const reply = (status, data) => new Response(typeof data === 'string' ? data : JSON.stringify(data), { status });
  const request = async (href, { method, body }) => {
    const u = new URL(href), id = decodeURIComponent(u.pathname.split('/files/')[1] ?? '');
    calls.push(method + ' ' + u.pathname);
    if (!id && method === 'POST') {
      const f = { parents: ['mydrive'], text: '', visible: true, ...JSON.parse(body), id: 'file-' + ++n };
      db.set(f.id, f); return reply(200, f);
    }
    if (!id) {
      let files = [...db.values()].filter(f => f.visible && !f.trashed);
      if (u.searchParams.get('q').includes("value='root'")) files = files.filter(f => f.appProperties?.role === 'root');
      const at = +(u.searchParams.get('pageToken') ?? 0);           // one per page, to exercise paging
      return reply(200, { files: files.slice(at, at + 1), nextPageToken: at + 1 < files.length ? String(at + 1) : undefined });
    }
    const f = db.get(id);
    if (!f?.visible) return reply(404, { error: { message: 'File not found', errors: [{ reason: 'notFound' }] } });
    if (method === 'PATCH') {
      if (u.pathname.startsWith('/upload')) f.text = body; else Object.assign(f, JSON.parse(body));
      return reply(200, { id, size: String(f.text.length) });
    }
    return u.searchParams.get('alt') === 'media' ? reply(200, f.text) : reply(200, f);
  };
  return { db, calls, drive: new Drive(() => 'token', request) };
}
const run = async (f, outside) => {
  const out = []; const failed = await runChecks(f.drive, outside, (name, state, detail) => out.push({ name, state, detail }));
  return { out, failed };
};

test('all checks pass and the test file is cleaned up', async () => {
  const f = fakeDrive(), { out, failed } = await run(f, 'private-file-1');
  assert.equal(failed, 0); assert.ok(out.every(r => r.state === 'pass'), JSON.stringify(out)); assert.equal(out.length, 7);
  assert.ok([...f.db.values()].find(x => x.name === 'boundary-test.txt').trashed);
  assert.ok(![...f.db.values()].some(x => x.name === 'should-not-exist.txt'));
});
test('a second run reuses the same root folder', async () => {
  const f = fakeDrive(); await run(f); const id = f.drive.rootId; await run(f);
  assert.equal(f.drive.rootId, id);
  assert.equal([...f.db.values()].filter(x => x.appProperties?.role === 'root').length, 1);
});
test('no link is reported as skipped, not passed', async () => {
  const { out } = await run(fakeDrive()); assert.equal(out.filter(r => r.state === 'skip').length, 1);
});
test('a visible file outside the folder fails the list check, and the guard still refuses it', async () => {
  const f = fakeDrive({ leak: true }), { out, failed } = await run(f, 'private-file-1');
  assert.equal(failed, 1);
  assert.match(out.find(r => r.state === 'fail').detail, /Tax/);
  await assert.rejects(f.drive.updateText('private-file-1', 'x'), GuardError);
  await assert.rejects(f.drive.trash('private-file-1'), GuardError);
  assert.equal(f.db.get('private-file-1').text, 'secret');
});
test('the guard refuses a file moved out of the folder', async () => {
  const f = fakeDrive(); await f.drive.openRoot(); const id = await f.drive.createText('a', 'x');
  f.db.get(id).parents = ['mydrive']; await assert.rejects(f.drive.readText(id), GuardError);
});
test('other Drive errors are not mistaken for a refusal', async () => {
  const d = new Drive(() => 't', async () => new Response('{}', { status: 500 })); d.rootId = 'r';
  await assert.rejects(d.assertInside('x'), e => e instanceof DriveError && e.status === 500);
});
test('links and IDs', () => {
  assert.equal(fileIdFrom('https://docs.google.com/document/d/1AbC_def-12345/edit'), '1AbC_def-12345');
  assert.equal(fileIdFrom('https://drive.google.com/open?id=1AbC_def-12345'), '1AbC_def-12345');
  assert.equal(fileIdFrom('https://drive.google.com/drive/folders/1AbC_def-12345'), '1AbC_def-12345');
  assert.equal(fileIdFrom('hello there'), null);
});
