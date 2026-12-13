import { beforeEach, expect, it, vi } from "vitest";
import { prepareSaveDeletion } from "./prepare-save-deletion";
const mocks=vi.hoisted(()=>({admin:vi.fn(),rpc:vi.fn()}));vi.mock("@/lib/supabase/admin",()=>({createAdminClient:mocks.admin}));
beforeEach(()=>{vi.resetAllMocks();mocks.admin.mockReturnValue({rpc:mocks.rpc});mocks.rpc.mockResolvedValue({data:[],error:null});});
it("revokes a run before allowing physical cleanup",async()=>{expect(await prepareSaveDeletion("owner","batch",null,true)).toBeNull();expect(mocks.rpc).toHaveBeenCalledWith("tombstone_generation_save",{p_owner:"owner",p_batch:"batch",p_image:null});});
it("waits out in-flight uploads before removing files",async()=>{mocks.rpc.mockResolvedValueOnce({data:[{lease_until:new Date(Date.now()+60000).toISOString()}],error:null});expect(await prepareSaveDeletion("owner","batch",null,true)).toContain("current upload");});
it("allows metadata-only removal after revocation without waiting for remote files",async()=>{mocks.rpc.mockResolvedValueOnce({data:[{lease_until:new Date(Date.now()+60000).toISOString()}],error:null});expect(await prepareSaveDeletion("owner","batch",null,false)).toBeNull();});
it("distinguishes a confirmed legacy record from a failed database lookup",async()=>{mocks.rpc.mockResolvedValueOnce({error:{message:"generation-save-not-found"}});expect(await prepareSaveDeletion("owner","batch",null,true)).toBeNull();mocks.rpc.mockResolvedValueOnce({error:{message:"database unavailable"}});expect(await prepareSaveDeletion("owner","batch",null,true)).toContain("could not be prepared");});
