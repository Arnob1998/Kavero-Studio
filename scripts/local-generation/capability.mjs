import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, lstat, rm } from 'node:fs/promises';
import path from 'node:path';
import { validateLocalPNG, LOCAL_IMAGE_MAX_BYTES } from '../../src/modules/model-providers/local/png.ts';
import { assertVerifiedPackageUnchanged, inspectHost, engineCommand } from './profile.mjs';

// The pinned command exposes one output shape. Evidence applies to this recipe only.
export async function verifyLocalRender(db, fingerprint, hardware, render) {
  const scope = JSON.stringify(['text-to-image:512x512:1:v1', fingerprint, hardware.identity,
    hardware.binding, hardware.backendIndex, process.versions.node]);
  db.exec('CREATE TABLE IF NOT EXISTS render_checks(scope TEXT PRIMARY KEY, digest TEXT NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS render_probe(slot INTEGER PRIMARY KEY CHECK(slot=1), token TEXT, expires INTEGER)');
  const token = randomUUID();
  const lease = db.prepare(`INSERT INTO render_probe VALUES(1,?,?)
    ON CONFLICT(slot) DO UPDATE SET token=excluded.token, expires=excluded.expires WHERE expires<=?`);
  if (!lease.run(token, Date.now()+300000, Date.now()).changes) throw Error('render-check-busy');
  try {
    const cached = db.prepare('SELECT digest FROM render_checks WHERE scope=?').get(scope);
    if (cached && /^[0-9a-f]{64}$/.test(cached.digest)) return;
    const result = validateLocalPNG(await render(), true);
    db.prepare('INSERT OR REPLACE INTO render_checks VALUES (?,?)').run(scope, result.sha256);
  } finally {
    db.prepare('DELETE FROM render_probe WHERE token=?').run(token);
  }
}

export async function checkInstalledRenderer(ledger, config, fingerprint, selected) {
  const {stateRoot, packageRoot} = config;
  await verifyLocalRender(ledger.db, fingerprint, selected, async () => {
    // Queued jobs wait for startup. Active or uncertain jobs already own the device.
    if (ledger.db.prepare("SELECT 1 FROM jobs WHERE state IN ('dispatching','running','cancel-requested','submission-unknown') LIMIT 1").get()) {
      throw Error('worker-jobs-outstanding');
    }
    const hardware = await inspectHost(stateRoot, true, packageRoot);
    if (hardware.binding !== selected.binding) throw Error('device-identity-changed');
    const dir = await mkdtemp(path.join(stateRoot, 'render-check-'));
    try {
      await writeFile(path.join(dir, 'prompt.txt'), 'A blue sailboat on a sunlit lake.');
      assertVerifiedPackageUnchanged(packageRoot);
      const {file, args} = engineCommand(packageRoot, dir, selected.backendIndex, fingerprint);
      await promisify(execFile)(file, args, { windowsHide:true, timeout:180000, maxBuffer:1048576 });
      assertVerifiedPackageUnchanged(packageRoot);
      const output = path.join(dir, 'final.png');
      const stat = await lstat(output);
      if (!stat.isFile() || stat.size > LOCAL_IMAGE_MAX_BYTES) throw Error('invalid-render');
      return await readFile(output);
    } finally {
      await rm(dir, {recursive:true, force:true});
    }
  });
}
