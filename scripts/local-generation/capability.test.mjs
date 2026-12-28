// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { pngFixture } from './png-fixture.mjs';
import { verifyLocalRender } from './capability.mjs';

it('requires a decoded 512px render and rechecks a changed runtime or package', async () => {
  const db = new DatabaseSync(':memory:');
  const hardware = {identity: {deviceId:'a',driver:'1'}, backendIndex:1};
  const render = vi.fn().mockResolvedValueOnce(Buffer.from('OK'))
    .mockResolvedValueOnce(pngFixture({width:256})).mockResolvedValueOnce(pngFixture()).mockResolvedValue(pngFixture({filter:1}));
  const check = (fingerprint='current') => verifyLocalRender(db, fingerprint, hardware, render);
  try {
    await expect(check()).rejects.toThrow();
    await expect(check()).rejects.toThrow();
    await expect(check()).rejects.toThrow();
    await check();
    await check();
    expect(render).toHaveBeenCalledTimes(4);
    hardware.identity.driver='2';
    await check();
    await check('new');
    expect(render).toHaveBeenCalledTimes(6);
  } finally { db.close(); }
});

it('does not launch a second setup render while verification is running', async () => {
  const db = new DatabaseSync(':memory:');
  const hardware = {identity:{deviceId:'a'},backendIndex:1};
  const pending = Promise.withResolvers();
  const render = vi.fn(() => pending.promise);
  const first = verifyLocalRender(db, 'current', hardware, render);
  const second = verifyLocalRender(db, 'other', hardware, render);
  pending.resolve(pngFixture({filter:1}));
  const result = await Promise.allSettled([first,second]);
  db.close();
  expect(result.map(item => item.status)).toEqual(['fulfilled','rejected']);
  expect(render).toHaveBeenCalledTimes(1);
});
