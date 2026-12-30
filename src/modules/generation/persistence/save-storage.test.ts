import { beforeEach, describe, expect, it, vi } from "vitest";
import { ensureSaveObject, resolveSaveStorage, createSaveMapping, bytesSHA, type SaveStorage } from "./save-storage";
import { StorageError, type StoredObjectRef } from "@/modules/storage/storage-provider";
const mocks=vi.hoisted(()=>({resolve:vi.fn(),connection:vi.fn(),token:vi.fn(),account:vi.fn(),reserve:vi.fn(),uploadDrive:vi.fn(),realpath:vi.fn(),stat:vi.fn()}));
vi.mock("@/modules/storage/managed/runtime",()=>({resolveRuntimeManagedStorageBackend:mocks.resolve}));
vi.mock("@/lib/google-drive",()=>({getGoogleDriveConnection:mocks.connection,getGoogleDriveAccessTokenForUser:mocks.token,uploadGoogleDriveFile:mocks.uploadDrive}));
vi.mock("@/lib/google-drive-account",()=>({getGoogleDriveAccountId:mocks.account,reserveGoogleDriveFileId:mocks.reserve}));
vi.mock("node:fs/promises",()=>({default:{realpath:mocks.realpath,stat:mocks.stat},realpath:mocks.realpath,stat:mocks.stat}));
const ref:StoredObjectRef={providerId:"kavero-managed",kind:"managed",purpose:"generated-image",objectKey:"owned-key",path:"owned-key",bucket:"kavero-generated-images",status:"available",version:1,metadata:{name:"image.png",backendProviderId:"local-filesystem"}};
function backend(){const objects=new Map<string,Buffer>();let loseAck=false;const readObject=vi.fn(async ({ref}:{ref:StoredObjectRef})=>{const bytes=objects.get(ref.objectKey);if(!bytes)throw new StorageError("missing",{code:"missing",providerId:"kavero-managed"});return{data:bytes,mimeType:"image/png"};});const uploadObject=vi.fn(async(input:{data:Buffer;metadata:Record<string,unknown>})=>{objects.set(String(input.metadata.objectKey),Buffer.from(input.data));if(loseAck)throw new Error("lost upload acknowledgement");return{ref};});return{objects,readObject,uploadObject,ensureReady:vi.fn(async()=>({ready:true})),id:"local-filesystem",lose:()=>{loseAck=true;}};}
beforeEach(()=>{vi.resetAllMocks();vi.stubGlobal("fetch",vi.fn());mocks.realpath.mockImplementation(async value=>value);mocks.stat.mockResolvedValue({dev:1,ino:2,isDirectory:()=>true});mocks.connection.mockResolvedValue({folder_id:"new-root"});mocks.token.mockResolvedValue("token");mocks.account.mockResolvedValue("original-account");});
describe("verified save storage",()=>{
 it("distinguishes replacement directories whose file IDs round to the same number", async () => {
   mocks.resolve.mockReturnValue({ ok: true, backend: backend() });
   const env = { KAVERO_STORAGE_PROVIDER: "kavero-managed", KAVERO_LOCAL_STORAGE_ROOT: "mounted" };
   let id = "9007199254740992";
   mocks.stat.mockImplementation(async (_path, options) => ({
     dev: 1, ino: options?.bigint ? BigInt(id) : Number(id), isDirectory: () => true,
   }));
   const storage = await resolveSaveStorage("owner", {}, undefined, { env });
   id = "9007199254740993";
   await expect(storage.assertLocation!()).rejects.toThrow("original storage location");
   await expect(resolveSaveStorage("owner", {}, storage.destination, { env })).rejects.toThrow("original storage location");
 });
 it("honors a verified restore only for the bound physical directory", async () => {
   mocks.resolve.mockReturnValue({ ok: true, backend: backend() });
   const env = { KAVERO_STORAGE_PROVIDER: "kavero-managed", KAVERO_LOCAL_STORAGE_ROOT: "restored" };
   const pinned = { providerId: "kavero-managed" as const, backendId: "local-filesystem" as const, location: bytesSHA("original|1|2") };
   const restore = { ...env, KAVERO_VERIFIED_STORAGE_RESTORE: bytesSHA("restored|1|2") + ":" + pinned.location };
   await expect(resolveSaveStorage("owner", {}, pinned, { env: restore })).resolves.toMatchObject({ destination: pinned });
   mocks.stat.mockResolvedValue({ dev: 1, ino: 3, isDirectory: () => true });
   await expect(resolveSaveStorage("owner", {}, pinned, { env: restore })).rejects.toThrow("does not match");
 });
 it("reuses matching existing managed bytes without another upload",async()=>{const b=backend();b.objects.set(ref.objectKey,Buffer.from([1,2,3]));await ensureSaveObject({destination:{providerId:"kavero-managed",backendId:"local-filesystem",location:"root"},backend:b as unknown as SaveStorage["backend"]},"owner",ref,Buffer.from([1,2,3]),"image/png",()=>{});expect(b.uploadObject).not.toHaveBeenCalled();});
 it("recovers an upload whose acknowledgement disappeared",async()=>{const b=backend();b.lose();await ensureSaveObject({destination:{providerId:"kavero-managed",backendId:"local-filesystem",location:"root"},backend:b as unknown as SaveStorage["backend"]},"owner",ref,Buffer.from([1,2,3]),"image/png",()=>{});expect(b.uploadObject).toHaveBeenCalledTimes(1);expect(b.objects.size).toBe(1);});
 it("does not redownload a successfully acknowledged immutable create",async()=>{const b=backend();await ensureSaveObject({destination:{providerId:"kavero-managed",backendId:"local-filesystem",location:"root"},backend:b as unknown as SaveStorage["backend"]},"owner",ref,Buffer.from([1,2,3]),"image/png",()=>{});expect(b.readObject).toHaveBeenCalledTimes(1);expect(b.uploadObject).toHaveBeenCalledTimes(1);});
 it("refuses different bytes at the pinned object key without overwriting",async()=>{const b=backend();b.objects.set(ref.objectKey,Buffer.from([9,9,9]));await expect(ensureSaveObject({destination:{providerId:"kavero-managed",backendId:"local-filesystem",location:"root"},backend:b as unknown as SaveStorage["backend"]},"owner",ref,Buffer.from([1,2,3]),"image/png",()=>{})).rejects.toThrow("differs");expect(b.uploadObject).not.toHaveBeenCalled();});
 it("refuses another Google account before touching a recorded file",async()=>{mocks.account.mockResolvedValueOnce("changed-account");await expect(resolveSaveStorage("owner",{}, {providerId:"google-drive",driveAccountId:"original-account",folderId:"old-root"})).rejects.toThrow("original Google account");expect(fetch).not.toHaveBeenCalled();});
 it("keeps the original Drive root after a same-account reconnect/provider switch",async()=>{const result=await resolveSaveStorage("owner",{},{providerId:"google-drive",driveAccountId:"original-account",folderId:"old-root"},{env:{KAVERO_STORAGE_PROVIDER:"kavero-managed"}});expect(result.destination).toMatchObject({folderId:"old-root"});});
 it("refuses a changed physical managed root",async()=>{const b=backend();mocks.resolve.mockReturnValue({ok:true,backend:b});const first=await resolveSaveStorage("owner",{},undefined,{env:{KAVERO_STORAGE_PROVIDER:"kavero-managed",KAVERO_LOCAL_STORAGE_ROOT:"root-a"}});await expect(resolveSaveStorage("owner",{},first.destination,{env:{KAVERO_STORAGE_PROVIDER:"kavero-managed",KAVERO_LOCAL_STORAGE_ROOT:"root-b"}})).rejects.toThrow("original storage location");});
 it("reuses an exact reserved Drive ID after a lost upload acknowledgement",async()=>{const bytes=Buffer.from([1,2,3]);const driveRef={...ref,providerId:"google-drive",kind:"connected",objectKey:"reserved-drive-file",externalId:"reserved-drive-file",metadata:{name:"image.png",folderId:"old-root"}} as StoredObjectRef;vi.mocked(fetch).mockResolvedValueOnce(new Response(null,{status:404})).mockResolvedValueOnce(Response.json({id:driveRef.objectKey,size:"3",mimeType:"image/png",sha256Checksum:bytesSHA(bytes),parents:["old-root"],trashed:false}));mocks.uploadDrive.mockRejectedValueOnce(new Error("lost acknowledgement"));await ensureSaveObject({token:"original-token",destination:{providerId:"google-drive",driveAccountId:"account",folderId:"old-root"}},"owner",driveRef,bytes,"image/png",()=>{});expect(mocks.uploadDrive).toHaveBeenCalledExactlyOnceWith("original-token",expect.objectContaining({id:"reserved-drive-file",folderId:"old-root"}));});
});
