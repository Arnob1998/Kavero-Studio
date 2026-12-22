// @vitest-environment node
import { afterEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { readBoundedStorageData } from "./bounded-read";
import { createLocalFilesystemStorageBackend } from "./backends/local-filesystem/local-filesystem-backend";
import { createSupabaseStorageBackend, type SupabaseStorageClient } from "./backends/supabase-storage/supabase-storage-backend";
import type { StoredObjectRef } from "./storage-provider";
let directory: string | undefined;
afterEach(async()=>{if(directory){await rm(directory,{recursive:true,force:true});directory=undefined;}});
it("bounds actual stream bytes and cancels without concatenating oversized data",async()=>{
 let cancelled=false;
 const stream=new ReadableStream<Uint8Array>({start(c){c.enqueue(new Uint8Array(3));c.enqueue(new Uint8Array(3));},cancel(){cancelled=true;}});
 await expect(readBoundedStorageData(stream,4)).rejects.toMatchObject({status:413});expect(cancelled).toBe(true);
});
it("rejects materialized and Blob bytes before copying/reading",async()=>{
 await expect(readBoundedStorageData(new Uint8Array(4),3)).rejects.toMatchObject({status:413});
 await expect(readBoundedStorageData(new Blob([new Uint8Array(4)]),3)).rejects.toMatchObject({status:413});
 expect(await readBoundedStorageData(new Uint8Array([1,2]),2)).toEqual(new Uint8Array([1,2]));
});
it("stops stalled readers even when cancellation never settles",async()=>{
 const controller=new AbortController();
 const stream=new ReadableStream<Uint8Array>({pull:()=>new Promise(()=>{}),cancel:()=>new Promise(()=>{})});
 const pending=readBoundedStorageData(stream,4,controller.signal);controller.abort();await expect(pending).rejects.toMatchObject({status:408});
});
it("bounds local file reads using the open file handle and leaves the file intact",async()=>{
 directory=await mkdtemp(join(tmpdir(),"kavero-bounded-source-"));
 const backend=createLocalFilesystemStorageBackend({root:directory});
 const stored=await backend.uploadObject({userId:"owner",purpose:"canvas-asset",name:"original.png",mimeType:"image/png",data:new Uint8Array([1,2,3])});
 await expect(backend.readObject({userId:"owner",ref:stored.ref,maxBytes:2})).rejects.toMatchObject({status:413});
 expect(new Uint8Array((await backend.readObject({userId:"owner",ref:stored.ref,maxBytes:3})).data as Uint8Array)).toEqual(new Uint8Array([1,2,3]));
 expect((await backend.readObject({userId:"owner",ref:stored.ref})).sizeBytes).toBe(3);
});
it("uses the installed Supabase SDK streaming download before materialization",async()=>{
 const client=createClient("http://127.0.0.1:9","synthetic-storage-key",{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async()=>new Response(new Uint8Array([1,2,3]))}});
 const backend=createSupabaseStorageBackend({client:client as unknown as SupabaseStorageClient});
 const ref:StoredObjectRef={providerId:"supabase-storage",kind:"managed",purpose:"canvas-asset",objectKey:"users/owner/source.png",bucket:"source",path:"users/owner/source.png",version:1,status:"available"};
 await expect(backend.readObject({userId:"owner",ref,maxBytes:2})).rejects.toMatchObject({status:413});
 expect((await backend.readObject({userId:"owner",ref,maxBytes:3})).data).toEqual(new Uint8Array([1,2,3]));
});
