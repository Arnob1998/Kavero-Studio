import { expect, test, type APIRequestContext } from "@playwright/test";
import { signInForGeneration } from "./save-retry";

const assets = "/api/canvas/assets";

async function upload(client: APIRequestContext, buffer: Buffer) {
  const response = await client.post(assets, {
    multipart: { file: { name: "poster.png", mimeType: "image/png", buffer } },
  });
  expect(response.status(), "Canvas upload").toBe(200);
  const { asset } = await response.json();
  expect(asset.id).toMatch(/^[a-f0-9-]{36}$/);
  return asset.id as string;
}

async function list(client: APIRequestContext) {
  const response = await client.get(assets);
  expect(response.status()).toBe(200);
  return (await response.json()).assets.map((asset: { id: string }) => asset.id);
}

async function checkBytes(client: APIRequestContext, id: string, expected: Buffer) {
  const response = await client.get(assets + "/" + id, { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  expect((await response.body()).equals(expected), "Stored PNG must match the uploaded bytes").toBe(true);
}

test("keeps same-name Canvas assets separate through deletion", async ({ page, browser, baseURL }) => {
  test.skip(process.env.KAVERO_E2E_FIXTURE !== "1" || !process.env.KAVERO_E2E_OTHER, "Disposable accounts only");
  test.setTimeout(120_000);
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  const other = await browser.newPage({ baseURL });
  try {
    await signInForGeneration(page);
    await signInForGeneration(other, process.env.KAVERO_E2E_OTHER);
    const first = Buffer.from(process.env.KAVERO_E2E_PNG!, "base64");
    const second = Buffer.from(process.env.KAVERO_E2E_OTHER_PNG!, "base64");
    expect(first.equals(second)).toBe(false);
    const owner = page.request;
    const peer = other.request;
    const id = await upload(owner, first);
    const otherId = await upload(peer, second);
    expect(otherId).not.toBe(id);
    expect(await list(owner)).toEqual([id]);
    expect(await list(peer)).toEqual([otherId]);
    const url = assets + "/" + id;
    expect((await peer.get(url, { maxRedirects: 0 })).status()).toBe(404);
    expect((await peer.delete(url)).status()).toBe(404);
    await checkBytes(owner, id, first);
    await checkBytes(peer, otherId, second);
    expect((await owner.delete(url)).status()).toBe(200);
    expect(await list(owner), "Deleted asset must leave the owner library").toEqual([]);
    expect((await owner.get(url)).status()).toBe(404);
    expect(await list(peer)).toEqual([otherId]);
    await checkBytes(peer, otherId, second);
  } finally {
    await other.close();
  }
});
