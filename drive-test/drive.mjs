// Small Google Drive client that refuses to work outside one root folder.
// `request` is fetch-like, so the tests can run it against a fake Drive.
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
export const ROOT_NAME = 'My Builder Library';

export class DriveError extends Error {
  constructor(status, reason, message) { super(message); this.status = status; this.reason = reason; }
}
export class GuardError extends Error {}

export class Drive {
  constructor(getToken, request = (...a) => fetch(...a)) {
    this.getToken = getToken; this.request = request; this.rootId = null;
  }

  async call(url, { method = 'GET', query = {}, json, body, type } = {}) {
    const u = new URL(url);
    for (const [k, v] of Object.entries(query)) if (v != null) u.searchParams.set(k, v);
    const headers = { Authorization: 'Bearer ' + this.getToken() };
    if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    else if (type) headers['Content-Type'] = type;
    const res = await this.request(u.href, { method, headers, body });
    if (!res.ok) {
      const e = (await res.json().catch(() => ({}))).error ?? {};
      throw new DriveError(res.status, e.errors?.[0]?.reason ?? '', e.message ?? 'Drive answered ' + res.status);
    }
    return res;
  }
  async json(url, options) { return (await this.call(url, options)).json(); }

  // Every file this app is allowed to see, across all result pages.
  async listVisible(q = 'trashed=false') {
    const files = []; let pageToken;
    do {
      const page = await this.json(API + '/files', { query: {
        q, pageToken, pageSize: 1000, spaces: 'drive',
        fields: 'nextPageToken,files(id,name,mimeType,size,parents,appProperties)' } });
      files.push(...page.files); pageToken = page.nextPageToken;
    } while (pageToken);
    return files;
  }

  // Finds the root by its app property, never by name. Creates it once.
  async openRoot() {
    const found = await this.listVisible("trashed=false and appProperties has { key='role' and value='root' }");
    if (found.length > 1) throw new GuardError('Found ' + found.length + ' root folders. Keep one and move the others to the bin.');
    const root = found[0] ?? await this.json(API + '/files', { method: 'POST',
      query: { fields: 'id,name' }, json: { name: ROOT_NAME, mimeType: FOLDER, appProperties: { role: 'root' } } });
    this.rootId = root.id;
    return { id: root.id, name: root.name, created: !found.length };
  }

  // The guard: follows parents upwards and passes only if they reach the root.
  async assertInside(id) {
    if (!this.rootId) throw new GuardError('No root folder is open.');
    const seen = new Set();
    for (let at = id; at !== this.rootId;) {
      if (!at || seen.has(at) || seen.size > 50) throw new GuardError('Not inside the root folder.');
      seen.add(at);
      let file;
      try { file = await this.json(API + '/files/' + encodeURIComponent(at), { query: { fields: 'parents,trashed' } }); }
      catch (e) {
        if (e instanceof DriveError && e.status === 404) throw new GuardError('Not inside the root folder. Google answered 404: this app cannot see it.');
        throw e;
      }
      if (file.trashed) throw new GuardError('The file is in the bin.');
      at = file.parents?.[0];
    }
  }

  async createText(name, text, parent = this.rootId) {
    await this.assertInside(parent);
    const file = await this.json(API + '/files', { method: 'POST', query: { fields: 'id' },
      json: { name, parents: [parent], mimeType: 'text/plain', appProperties: { role: 'test' } } });
    await this.updateText(file.id, text);
    return file.id;
  }
  async updateText(id, text) {
    await this.assertInside(id);
    return this.json(UPLOAD + '/files/' + encodeURIComponent(id), { method: 'PATCH',
      query: { uploadType: 'media', fields: 'id,size' }, body: text, type: 'text/plain' });
  }
  async readText(id) {
    await this.assertInside(id);
    return (await this.call(API + '/files/' + encodeURIComponent(id), { query: { alt: 'media' } })).text();
  }
  async trash(id) {
    if (id === this.rootId) throw new GuardError('The root folder itself cannot be binned here.');
    await this.assertInside(id);
    return this.json(API + '/files/' + encodeURIComponent(id), { method: 'PATCH', query: { fields: 'id' }, json: { trashed: true } });
  }
  about() { return this.json(API + '/about', { query: { fields: 'storageQuota,user(emailAddress)' } }); }
}

// Accepts a Drive or Docs link, or a bare file ID.
export function fileIdFrom(text) {
  const s = text.trim();
  const m = s.match(/\/(?:d|folders)\/([\w-]{10,})/) ?? s.match(/[?&]id=([\w-]{10,})/) ?? s.match(/^([\w-]{10,})$/);
  return m ? m[1] : null;
}

// Runs the proof. `report(name, 'pass' | 'fail' | 'skip', detail)` is called once per check.
export async function runChecks(drive, outsideId, report) {
  let testId, failed = 0;
  const check = async (name, fn) => {
    try { report(name, 'pass', await fn()); return true; }
    catch (e) { failed++; report(name, 'fail', e.message); return false; }
  };
  const need = (ok, message) => { if (!ok) throw new Error(message); };
  if (!await check('Open the root folder', async () => {
    const r = await drive.openRoot();
    return (r.created ? 'Created' : 'Found') + ' "' + r.name + '", ID ' + r.id;
  })) return failed;

  try {
    if (await check('Create a test file inside it', async () => {
      testId = await drive.createText('boundary-test.txt', 'first');
      need(await drive.readText(testId) === 'first', 'The file did not read back correctly.');
      return 'File ID ' + testId;
    })) await check('Update it and keep the same ID', async () => {
      const r = await drive.updateText(testId, 'second version');
      need(r.id === testId, 'The ID changed.');
      need(await drive.readText(testId) === 'second version', 'The new text did not read back.');
      return 'Same ID, new content, ' + r.size + ' bytes';
    });

    await check('Everything this app can see is inside the folder', async () => {
      const files = await drive.listVisible();
      need(files.some(f => f.id === drive.rootId), 'The list did not include the root folder, so it proves nothing.');
      const out = [];
      for (const f of files) {
        try { await drive.assertInside(f.id); }
        catch (e) { if (e instanceof GuardError) out.push(f.name); else throw e; }
      }
      need(!out.length, 'Visible but outside the folder: ' + out.join(', '));
      return files.length + ' visible, all inside';
    });

    await check('Creating a file outside the folder is refused', async () => {
      let id;
      try { id = await drive.createText('should-not-exist.txt', '', 'root'); }
      catch (e) { if (e instanceof GuardError) return 'Refused: ' + e.message; throw e; }
      throw new Error('It was created, ID ' + id + '. Delete it by hand.');
    });

    if (outsideId) await check('Reading your unrelated file is refused', async () => {
      try { await drive.readText(outsideId); }
      catch (e) { if (e instanceof GuardError) return 'Refused: ' + e.message; throw e; }
      throw new Error('The app could read it.');
    });
    else report('Reading your unrelated file is refused', 'skip', 'No link was given, so this was not tested.');
  } finally {
    if (testId) await check('Clean up the test file', async () => { await drive.trash(testId); return 'Moved to the bin. The root folder stays.'; });
  }
  return failed;
}
