import { randomBytes, randomUUID, createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile, link, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { CompactEncrypt, compactDecrypt } from "jose";
import { lock } from "proper-lockfile";

export type Model = { slug: string; name: string };
export type Registration = { client: string; subject: string };
export type Session = {
  id: string; email: string; access: string; refresh: string; idToken: string;
  expires: number; models: Model[];
};
export type Account = {
  registration?: Registration;
  session?: Session;
  pending?: {
    state: string; nonce: string; verifier: string; binding: string;
    origin: string; expires: number; client?: string;
  };
};

export const random = () => randomBytes(32).toString("base64url");
export const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
const directory = () => process.env.KAVERO_CHATGPT_DIR || join(homedir(), ".kavero", "chatgpt");
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";

// Publish only complete files, including when two local server processes start together.
async function host() {
  const root = directory();
  await mkdir(root, { recursive: true, mode: 0o700 });
  const file = join(root, "host.json");
  const load = async () => JSON.parse(await readFile(file, "utf8")) as { id: string; key: string };
  try { return await load(); } catch (error) { if (!missing(error)) throw error; }
  const temporary = join(root, random());
  await writeFile(temporary, JSON.stringify({ id: "urn:uuid:" + randomUUID(), key: random() }), { mode: 0o600, flag: "wx" });
  try { await link(temporary, file); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally { await unlink(temporary); }
  return load();
}

export async function seal(purpose: string, value: unknown) {
  const { key } = await host();
  return new CompactEncrypt(Buffer.from(JSON.stringify(value)))
    .setProtectedHeader({ alg: "dir", enc: "A256GCM", typ: purpose })
    .encrypt(Buffer.from(key, "base64url"));
}

export async function open<T>(purpose: string, data: string): Promise<T> {
  const { key } = await host();
  const result = await compactDecrypt(data, Buffer.from(key, "base64url"), {
    keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"],
  });
  if (result.protectedHeader.typ !== purpose) throw new Error("Invalid record");
  return JSON.parse(Buffer.from(result.plaintext).toString("utf8"));
}

export async function account(owner: string): Promise<Account> {
  const id = digest(owner);
  try { return await open<Account>(id, await readFile(join(directory(), id), "utf8")); }
  catch (e) { if (missing(e)) return {}; throw e; }
}

// Keep rotating refresh tokens and one-use OAuth attempts serialized across workers.
export async function update<T>(owner: string, action: (record: Account, hostId: string) => Promise<T>) {
  const { id: hostId } = await host();
  const id = digest(owner);
  const file = join(directory(), id);
  const release = await lock(file, { realpath: false, stale: 60000, retries: { retries: 32, minTimeout: 100, maxTimeout: 500 } });
  try {
    const record = await account(owner);
    const result = await action(record, hostId);
    const temporary = file + "." + random();
    await writeFile(temporary, await seal(id, record), { mode: 0o600, flag: "wx" });
    await rename(temporary, file);
    return result;
  } finally { await release(); }
}
