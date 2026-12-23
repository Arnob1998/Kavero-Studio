vi.mock("@/modules/generation/persistence/save-storage", () => ({ resolveSaveStorage: mocks.resolve }));
import { beforeEach, expect, it, vi } from "vitest";
import { prepareSaveDeletion } from "./prepare-save-deletion";
const mocks=vi.hoisted(()=>({admin:vi.fn(),rpc:vi.fn(),batch:vi.fn(),resolve:vi.fn()}));vi.mock("@/lib/supabase/admin",()=>({createAdminClient:mocks.admin}));
beforeEach(()=>{vi.resetAllMocks();mocks.batch.mockResolvedValue({data:null,error:null});
  mocks.admin.mockReturnValue({rpc:mocks.rpc,from:()=>({select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),maybeSingle:mocks.batch})});mocks.rpc.mockResolvedValue({data:[],error:null});});
it("revokes a run before allowing physical cleanup",async()=>{expect(await prepareSaveDeletion("owner","batch",null,true)).toBeNull();expect(mocks.rpc).toHaveBeenCalledWith("tombstone_generation_save",{p_owner:"owner",p_batch:"batch",p_image:null});});
it("waits out in-flight uploads before removing files",async()=>{mocks.rpc.mockResolvedValueOnce({data:[{lease_until:new Date(Date.now()+60000).toISOString()}],error:null});expect(await prepareSaveDeletion("owner","batch",null,true)).toContain("current upload");});
it("allows metadata-only removal after revocation without waiting for remote files",async()=>{mocks.rpc.mockResolvedValueOnce({data:[{lease_until:new Date(Date.now()+60000).toISOString()}],error:null});expect(await prepareSaveDeletion("owner","batch",null,false)).toBeNull();});
it("distinguishes a confirmed legacy record from a failed database lookup",async()=>{mocks.rpc.mockResolvedValueOnce({error:{message:"generation-save-not-found"}});expect(await prepareSaveDeletion("owner","batch",null,true)).toBeNull();mocks.rpc.mockResolvedValueOnce({error:{message:"database unavailable"}});expect(await prepareSaveDeletion("owner","batch",null,true)).toContain("could not be prepared");});

it("blocks linked files for both durable and legacy saves", async () => {
  const linked = { error: { message: "gallery-image-used-in-canvas" } };
  mocks.rpc.mockResolvedValueOnce(linked);
  expect(await prepareSaveDeletion("owner", "batch", null, true)).toContain("Canvas");
  mocks.rpc.mockResolvedValueOnce({ error: { message: "generation-save-not-found" } }).mockResolvedValueOnce(linked);
  expect(await prepareSaveDeletion("owner", "batch", null, false)).toContain("Canvas");
  expect(mocks.rpc).toHaveBeenLastCalledWith("claim_legacy_gallery_deletion", { p_owner: "owner", p_batch: "batch", p_image: null });
});
it("stops cleanup if the legacy claim cannot be recorded", async () => {
  mocks.rpc.mockResolvedValueOnce({ error: { message: "generation-save-not-found" } }).mockResolvedValueOnce({ error: { message: "offline" } });
  expect(await prepareSaveDeletion("owner", "batch", null, true)).toContain("could not be prepared");
});

it("keeps the deletion unclaimed until the original volume returns", async () => {
  const destination = { providerId: "kavero-managed", backendId: "local-filesystem", location: "original" };
  mocks.batch.mockResolvedValue({ data: { destination }, error: null });
  mocks.resolve.mockRejectedValueOnce(Error("replacement volume")).mockResolvedValueOnce({ destination });
  expect(await prepareSaveDeletion("owner", "batch", null, true)).toContain("original storage location");
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(await prepareSaveDeletion("owner", "batch", null, true)).toBeNull();
  expect(mocks.rpc).toHaveBeenCalledOnce();
});
