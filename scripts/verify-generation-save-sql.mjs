// Disposable PostgreSQL proof. No app env files, credentials, host mounts or networking.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const duplicateDispatch = process.argv[2] === "--duplicate-dispatch";
assert(process.argv.length === 2 || (duplicateDispatch && process.argv.length === 3), "Unknown option");
const name = "kavero-save-contract-" + randomUUID().slice(0,8);
const owner = randomUUID(), other = randomUUID();
let created = false, checks = 0;
function docker(args, input) {
  const result = spawnSync("docker", args, { input, encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || "Docker failed");
  return result.stdout.trim();
}
const prefix = "set statement_timeout='10s';set lock_timeout='8s';";
const sql = input => docker(["exec","-i",name,"psql","-XqAt","-v","ON_ERROR_STOP=1","-U","postgres"],prefix+input);
const literal = value => value == null ? "null" : "'"+String(value).replaceAll("'","''")+"'";
const json = value => literal(JSON.stringify(value))+"::jsonb";
const check = (actual, expected) => { assert.deepEqual(actual, expected); checks++; };
const rejects = (statement, message) => { assert.throws(() => sql(statement), message); checks++; };
function connection(input, onLocked) {
  const child = spawn("docker",["exec","-i",name,"psql","-XqAt","-v","ON_ERROR_STOP=1","-U","postgres"],{windowsHide:true});
  let out="",err="",notified=false;
  child.stdout.on("data",chunk=>{out+=chunk;if(!notified&&out.includes("locked")){notified=true;onLocked?.();}});
  child.stderr.on("data",chunk=>err+=chunk);
  child.stdin.end(prefix+input);
  return new Promise((resolve,reject)=>{child.on("error",reject);child.on("close",code=>code===0?resolve(out.trim()):reject(new Error(err)));});
}
function fixture(provider="kavero-managed", count=1, user=owner) {
  const batch=randomUUID();
  return { batch, owner:user, run:{prompt:"A fixture",model_id:"fixture-model",model_label:"Fixture",settings:{count},generated_text:null,reference_images:[]},
    destination:provider==="google-drive"?{providerId:provider,driveAccountId:"original-google-account",folderId:"original-folder"}:{providerId:provider,backendId:"local-filesystem",location:"original-root-fingerprint"},
    outputs:Array.from({length:count},(_,i)=>({id:randomUUID(),outputId:randomUUID(),variant:i+1,mimeType:"image/png",sizeBytes:3,sha256:"a".repeat(64)})) };
}
const registration=c=>`select * from public.register_generation_save('${c.owner}','${c.batch}',${json(c.run)},${json(c.destination)},${json(c.outputs)})`;
function register(c) { return JSON.parse(sql(`set role service_role; select jsonb_agg(to_jsonb(s) order by variant) from (${registration(c)}) s;`)); }
const claimSQL=(c,i,token)=>`select * from public.claim_generation_save('${c.owner}','${c.outputs[i].id}','${token}')`;
function claim(c,i,token){return JSON.parse(sql(`set role service_role;select row_to_json(s) from (${claimSQL(c,i,token)}) s;`));}
const checkpointSQL=(c,i,token,action,mapping=null)=>`select * from public.checkpoint_generation_save('${c.owner}','${c.outputs[i].id}','${token}',${literal(action)},${mapping?json(mapping):"null"})`;
function checkpoint(c,i,token,action,mapping=null){return JSON.parse(sql(`set role service_role;select row_to_json(s) from (${checkpointSQL(c,i,token,action,mapping)}) s;`));}
function mapping(c,i) {
  const output=c.outputs[i], drive=c.destination.providerId==="google-drive";
  function ref(metadata) {
    const key=drive?(metadata?"reserved-metadata-":"reserved-image-")+output.id:`users/${c.owner}/generation-saves/${c.batch}/${output.id}/${metadata?"metadata.json":"image.png"}`;
    return {providerId:c.destination.providerId,kind:drive?"connected":"managed",purpose:metadata?"generated-metadata":"generated-image",objectKey:key,
      ...(drive?{externalId:key}:{bucket:metadata?"kavero-generated-metadata":"kavero-generated-images",path:key}),status:"available",version:1,
      metadata:{name:metadata?"metadata.json":"image.png",...(drive?{driveAccountId:c.destination.driveAccountId,folderId:c.destination.folderId}:{backendProviderId:c.destination.backendId})}};
  }
  return {imageRef:ref(false),metadataRef:ref(true),metadataBody:JSON.stringify({generationId:c.batch,imageId:output.id,outputId:output.outputId,sha256:output.sha256,mimeType:output.mimeType,sizeBytes:output.sizeBytes})};
}
function ready(c,i=0){const token=randomUUID();claim(c,i,token);checkpoint(c,i,token,"mapping",mapping(c,i));return token;}
const state=(c,i=0)=>sql(`select state from public.generation_save_outputs where id='${c.outputs[i].id}';`);
try {
  docker(["run","--rm","--network","none","-d","--name",name,"-e","POSTGRES_PASSWORD="+randomUUID(),"postgres:17-alpine"]);created=true;
  let readyDB=false;
  for(let i=0;i<60;i++){if(spawnSync("docker",["exec",name,"pg_isready","-h","127.0.0.1","-U","postgres"],{windowsHide:true,stdio:"ignore"}).status===0){readyDB=true;break;}await new Promise(resolve=>setTimeout(resolve,250));}
  if(!readyDB)throw new Error("Disposable PostgreSQL did not start");
  const schema=readFileSync("supabase/schema.sql","utf8");
  function table(name){const marker="create table if not exists public."+name+" (";const start=schema.indexOf(marker);assert(start>=0);return schema.slice(start,schema.indexOf(";",start)+1);}
  sql(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);insert into auth.users values('${owner}'),('${other}');`+table("generation_runs")+table("generated_images"));
  const verification = readFileSync("supabase/migrations/202612270002_model_verifications.sql","utf8");
  sql(verification); sql(verification);
  for (const role of ["anon","authenticated"]) {
    check(sql(`select has_table_privilege('${role}','public.model_verifications','select,insert,update,delete')`),"f");
  }
  const quote=randomUUID();
  sql(`set role service_role;insert into public.model_verifications(owner_id,scope_hash,confirmation,expires_at,estimate_usd)
       values ('${owner}','scope','${quote}',now()+interval '5 minutes',0.07);`);
  const consume = (user,price) => sql(`set role service_role;update public.model_verifications set confirmation=null
    where owner_id='${user}' and scope_hash='scope' and estimate_usd=${price}
    and confirmation='${quote}' and expires_at>now() returning owner_id;`);
  check(consume(other,0.07),"");
  check(consume(owner,0.08),"");
  check(consume(owner,0.07),owner);
  check(consume(owner,0.07),"");
  const migration=readFileSync("supabase/migrations/202612130001_generation_save_contract.sql","utf8");
  sql(migration);sql(migration);sql(readFileSync("supabase/migrations/202612130002_generation_save_variants.sql","utf8"));check(sql("select count(*) from public.generation_save_batches"),"0");
  const multiOutput=fixture("kavero-managed",2);multiOutput.outputs[1].variant=1;
  check(register(multiOutput).length,2);
  const c=fixture("kavero-managed",2);
  check(register(c).map(row=>row.output_id),c.outputs.map(row=>row.outputId));
  check(register(c).map(row=>row.id),c.outputs.map(row=>row.id));
  const reversed=structuredClone(c);reversed.outputs.reverse();check(register(reversed).map(row=>row.id),c.outputs.map(row=>row.id));
  check(sql(`select count(*) from public.generation_runs where id='${c.batch}';`),"0");
  for(const mutate of [x=>x.run.prompt="changed",x=>x.destination.location="changed-root",x=>x.outputs[0].sha256="b".repeat(64),x=>x.outputs.pop(),x=>x.outputs[0].outputId="changed-output"]){const changed=structuredClone(c);mutate(changed);rejects(registration(changed),/immutable-generation-save/);}
  const foreign=structuredClone(c);foreign.owner=other;rejects(registration(foreign),/generation-save-not-found/);
  const malformed=fixture();malformed.destination.backendId=null;rejects(registration(malformed),/destination-invalid/);
  const inline=fixture();inline.run.reference_images=[{dataUrl:"data:image/png;base64,AAAA"}];rejects(registration(inline),/reference-bytes-not-allowed/);
  const duplicated=fixture("kavero-managed",2);duplicated.outputs[1].outputId=duplicated.outputs[0].outputId;rejects(registration(duplicated),/duplicate key|output-invalid/);check(sql(`select count(*) from public.generation_save_batches where id='${duplicated.batch}';`),"0");
  const token=ready(c), competing=randomUUID();check(claim(c,0,competing).attempt_token,token);
  rejects(checkpointSQL(c,0,competing,"finish"),/attempt-expired/);
  rejects(`select public.claim_generation_save('${other}','${c.outputs[0].id}','${competing}');`,/not-found/);
  for(const mutate of [x=>x.imageRef.objectKey="users/foreign/asset",x=>x.imageRef.metadata.backendProviderId="supabase-storage",x=>x.imageRef.purpose="canvas-asset",x=>x.imageRef.version="1",x=>x.metadataBody="{}"]){const changed=mapping(c,0);mutate(changed);rejects(checkpointSQL(c,0,token,"mapping",changed),/mapping-invalid/);}
  const altered=mapping(c,0);altered.imageRef.metadata.name="a different name";rejects(checkpointSQL(c,0,token,"mapping",altered),/immutable-generation-save-mapping/);
  rejects(checkpointSQL(c,0,token,"finish",altered),/immutable-generation-save-mapping/);
  check(checkpoint(c,0,token,"renew").state,"saving");
  check(checkpoint(c,0,token,"finish").state,"saved");
  check(checkpoint(c,0,token,"finish").state,"saved");
  check(sql(`select count(*) from public.generated_images where generation_id='${c.batch}';`),"1");
  check(sql(`select storage_ref->>'objectKey' from public.generated_images where id='${c.outputs[0].id}';`),mapping(c,0).imageRef.objectKey);
  check(state(c,1),"pending"); // one output's success never acknowledges another output
  const secondToken=ready(c,1);checkpoint(c,1,secondToken,"fail");const retryToken=randomUUID();check(claim(c,1,retryToken).attempt_token,retryToken);
  rejects(checkpointSQL(c,1,secondToken,"finish"),/attempt-expired/);
  check(checkpoint(c,1,retryToken,"mapping",mapping(c,1)).object_mapping,mapping(c,1));
  check(checkpoint(c,1,retryToken,"finish").state,"saved");
  sql(`delete from public.generated_images where id='${c.outputs[0].id}';`);
  check(state(c),"deleted");check(claim(c,0,randomUUID()).state,"deleted");rejects(checkpointSQL(c,0,token,"finish"),/deleted/);
  check(sql(`select state from public.generation_save_batches where id='${c.batch}';`),"open");check(register(c)[0].state,"deleted");
  sql(`delete from public.generation_runs where id='${c.batch}';`);check(state(c,1),"deleted");rejects(registration(c),/generation-save-deleted/);
  check(sql(`select count(*) from public.generated_images where generation_id='${c.batch}';`),"0");

  const drive=fixture("google-drive");register(drive);const driveToken=ready(drive);
  for(const mutate of [x=>x.imageRef.metadata.driveAccountId="another-account",x=>x.metadataRef.metadata.folderId="another-folder",x=>x.imageRef.externalId="another-file"]){const changed=mapping(drive,0);mutate(changed);rejects(checkpointSQL(drive,0,driveToken,"mapping",changed),/mapping-invalid/);}
  check(checkpoint(drive,0,driveToken,"finish").state,"saved");check(sql(`select drive_file_id from public.generated_images where id='${drive.outputs[0].id}';`),mapping(drive,0).imageRef.objectKey);
  const changedAccount=structuredClone(drive);changedAccount.destination.driveAccountId="new-account";rejects(registration(changedAccount),/immutable-generation-save/);

  const expiring=fixture();register(expiring);const oldToken=ready(expiring);sql(`update public.generation_save_outputs set lease_until=now()-interval '1 second' where id='${expiring.outputs[0].id}';`);
  rejects(checkpointSQL(expiring,0,oldToken,"renew"),/attempt-expired/);const freshToken=randomUUID();check(claim(expiring,0,freshToken).attempt_token,freshToken);rejects(checkpointSQL(expiring,0,oldToken,"finish"),/attempt-expired/);
  const cancelled=fixture();register(cancelled);const cancelToken=ready(cancelled);
  rejects(`select public.tombstone_generation_save('${other}','${cancelled.batch}',null);`,/not-found/);
  sql(`set role service_role;select count(*) from public.tombstone_generation_save('${owner}','${cancelled.batch}',null);`);
  check(state(cancelled),"deleted");check(sql(`select attempt_token is null and lease_until is not null and object_mapping is not null from public.generation_save_outputs where id='${cancelled.outputs[0].id}';`),"t");
  rejects(checkpointSQL(cancelled,0,cancelToken,"finish"),/deleted/);rejects(registration(cancelled),/deleted/);

  const atomic=fixture();register(atomic);const atomicToken=ready(atomic), collision=randomUUID();
  sql(`insert into public.generation_runs(id,user_id,prompt,model_id,model_label) values('${collision}','${other}','other','other','other');insert into public.generated_images(id,user_id,generation_id,drive_file_id) values('${atomic.outputs[0].id}','${other}','${collision}','legacy-file');`);
  rejects(checkpointSQL(atomic,0,atomicToken,"finish"),/duplicate key/);
  check(sql(`select count(*) from public.generation_runs where id='${atomic.batch}';`),"0");check(state(atomic),"saving");
  sql(`delete from public.generation_runs where id='${collision}';`);check(checkpoint(atomic,0,atomicToken,"finish").state,"saved");

  const claimRace=fixture();register(claimRace);const contenderA=randomUUID(),contenderB=randomUUID();
  const claims=await Promise.all([connection(`select row_to_json(s) from (${claimSQL(claimRace,0,contenderA)}) s;`),connection(`select row_to_json(s) from (${claimSQL(claimRace,0,contenderB)}) s;`)]);
  const winningTokens=claims.map(value=>JSON.parse(value).attempt_token);
  check(new Set(winningTokens).size,1);check([contenderA,contenderB].includes(winningTokens[0]),true);
  check(state(claimRace),"saving");
  const concurrent=fixture();register(concurrent);const concurrentToken=ready(concurrent);
  await Promise.all([connection(checkpointSQL(concurrent,0,concurrentToken,"finish")),connection(checkpointSQL(concurrent,0,concurrentToken,"finish"))]);
  check(state(concurrent),"saved");check(sql(`select count(*) from public.generated_images where generation_id='${concurrent.batch}';`),"1");
  const race=fixture("kavero-managed",2);register(race);const first=ready(race);checkpoint(race,0,first,"finish");const last=ready(race,1);
  let locked;const lockedPromise=new Promise(resolve=>locked=resolve);
  const deleting=connection(`begin;select id from public.generation_runs where id='${race.batch}' for update;select 'locked';select pg_sleep(0.5);delete from public.generation_runs where id='${race.batch}';commit;`,locked);
  await lockedPromise;
  await assert.rejects(connection(checkpointSQL(race,1,last,"finish")),/deleted/);checks++;
  await deleting;check(state(race,1),"deleted");check(sql(`select count(*) from public.generation_runs where id='${race.batch}';`),"0");
  const publishFirst=fixture("kavero-managed",2);register(publishFirst);const firstToken=ready(publishFirst);checkpoint(publishFirst,0,firstToken,"finish");const pendingToken=ready(publishFirst,1);
  let published;const publishedPromise=new Promise(resolve=>published=resolve);
  const publishing=connection(`begin;${checkpointSQL(publishFirst,1,pendingToken,"finish")};select 'locked';select pg_sleep(0.5);commit;`,published);
  await publishedPromise;await connection(`delete from public.generation_runs where id='${publishFirst.batch}';`);await publishing;
  check(state(publishFirst,1),"deleted");check(sql(`select count(*) from public.generated_images where generation_id='${publishFirst.batch}';`),"0");

  const userDelete=fixture();register(userDelete);const userDeleteToken=ready(userDelete);checkpoint(userDelete,0,userDeleteToken,"finish");
  sql(`alter table public.generation_runs enable row level security;alter table public.generated_images enable row level security;
    grant select,delete on public.generation_runs,public.generated_images to authenticated;
    create policy fixture_owner_runs on public.generation_runs for all to authenticated using(user_id=nullif(current_setting('request.jwt.claim.sub',true),'')::uuid);
    create policy fixture_owner_images on public.generated_images for all to authenticated using(user_id=nullif(current_setting('request.jwt.claim.sub',true),'')::uuid);
    set role authenticated;set request.jwt.claim.sub='${owner}';delete from public.generated_images where id='${userDelete.outputs[0].id}';`);
  check(state(userDelete),"deleted");
  sql(`set role authenticated;set request.jwt.claim.sub='${other}';delete from public.generation_runs where id='${userDelete.batch}';`);
  check(sql(`select state from public.generation_save_batches where id='${userDelete.batch}';`),"open");
  sql(`set role authenticated;set request.jwt.claim.sub='${owner}';delete from public.generation_runs where id='${userDelete.batch}';`);
  check(sql(`select state from public.generation_save_batches where id='${userDelete.batch}';`),"deleted");

  for(const role of ["anon","authenticated"]){rejects(`set role ${role};select * from public.generation_save_outputs;`,/permission denied/);rejects(`set role ${role};${claimSQL(expiring,0,randomUUID())};`,/permission denied/);}
  rejects(`set role service_role;delete from public.generation_save_outputs;`,/permission denied/);
  rejects(`set role service_role;update public.generation_save_batches set state='open';`,/permission denied/);
  check(sql("select has_function_privilege('service_role','public.validate_generation_save_mapping(public.generation_save_outputs,jsonb,jsonb)','execute');"),"f");
  check(sql(`select count(*) from (values
    ('public.register_generation_save(uuid,uuid,jsonb,jsonb,jsonb)'),
    ('public.claim_generation_save(uuid,uuid,uuid)'),
    ('public.checkpoint_generation_save(uuid,uuid,uuid,text,jsonb)'),
    ('public.tombstone_generation_save(uuid,uuid,uuid)')) f(signature)
    where not has_function_privilege('service_role',signature,'execute') or has_function_privilege('anon',signature,'execute') or has_function_privilege('authenticated',signature,'execute');`),"0");
  const extraOwner=randomUUID();sql(`insert into auth.users values('${extraOwner}');`);const owned=fixture("kavero-managed",1,extraOwner);register(owned);const ownedToken=ready(owned);checkpoint(owned,0,ownedToken,"finish");sql(`delete from auth.users where id='${extraOwner}';`);
  check(sql(`select count(*) from public.generation_save_batches where owner_id='${extraOwner}';`),"0");check(sql(`select count(*) from public.generation_save_outputs where owner_id='${extraOwner}';`),"0");
  sql(migration);check(state(cancelled),"deleted");check(state(concurrent),"saved");
  // PD-6B: paid dispatch identities survive restarts, loss and deleted history.
  const submissionMigration=readFileSync("supabase/migrations/202612130003_generation_submissions.sql","utf8");
  sql(submissionMigration);sql(submissionMigration);
  const sub={owner,id:randomUUID(),key:randomUUID(),hash:"b".repeat(64),runner:randomUUID(),count:3};
  const regSub=(c)=>`select * from public.register_generation_submission('${c.owner}','${c.id}','${c.key}','${c.hash}','${c.runner}',${c.count})`;
  const readSub=c=>JSON.parse(sql(`set role service_role;select row_to_json(s) from (${regSub(c)}) s;`));
  const dispatch=(c,v,t)=>`select * from public.claim_generation_dispatch('${c.owner}','${c.id}','${c.runner}',${v},'${t}')`;
  const dispatchRow=(c,v,t)=>JSON.parse(sql(`set role service_role;select row_to_json(s) from (${dispatch(c,v,t)}) s;`));
  const mark=(c,v,t,action,outputs=null)=>`select * from public.checkpoint_generation_dispatch('${c.owner}','${c.id}',${v},'${t}','${action}',${outputs===null?"null":json(outputs)})`;
  const markRow=(c,v,t,a,o)=>JSON.parse(sql(`set role service_role;select row_to_json(s) from (${mark(c,v,t,a,o)}) s;`));
  check(readSub(sub).id,sub.id);
  const duplicate={...sub,id:randomUUID(),runner:randomUUID()};
  check(readSub(duplicate).runner_token,sub.runner);
  check(sql(`select count(*) from public.generation_submission_variants where submission_id='${sub.id}'`),"3");
  rejects(regSub({...duplicate,hash:"c".repeat(64)}),/submission-conflict/);
  rejects(regSub({...duplicate,count:2}),/submission-conflict/);
  const foreignSub={...sub,owner:other,id:randomUUID(),runner:randomUUID()};check(readSub(foreignSub).owner_id,other);
  rejects(dispatch(foreignSub,1,randomUUID()).replace(foreignSub.id,sub.id),/not-owned/);
  rejects(dispatch(duplicate,1,randomUUID()),/not-owned/);
  if (duplicateDispatch) {
    // Only the disposable database receives a claim function that lets both workers win.
    const guard = "if receipt.state='queued' then";
    assert.equal(submissionMigration.split(guard).length, 2, "Expected one dispatch guard");
    sql(submissionMigration.replace(guard, "if receipt.state in ('queued','dispatched') then"));
  }
  const dispatchA=randomUUID(),dispatchB=randomUUID();
  const contenders=await Promise.all([connection(`set role service_role;select row_to_json(s) from (${dispatch(sub,1,dispatchA)}) s;`),connection(`set role service_role;select row_to_json(s) from (${dispatch(sub,1,dispatchB)}) s;`)]);
  const claimsForVariant = contenders.map(value => JSON.parse(value));
  const tokens = [dispatchA, dispatchB];
  const winners = claimsForVariant.filter((row, index) =>
    row.state === "dispatched" && row.dispatch_token === tokens[index]);
  assert.equal(winners.length, 1, "Exactly one worker must own the generation dispatch");
  checks++;
  const winningToken=claimsForVariant[0].dispatch_token;
  check(claimsForVariant[1].dispatch_token,winningToken);
  check(dispatchRow(sub,1,randomUUID()).dispatch_token,winningToken);
  markRow(sub,1,winningToken,"unknown");check(dispatchRow(sub,1,randomUUID()).state,"unknown");
  // Received output can be confirmed by its original worker after an uncertain receipt.
  const descriptor={id:randomUUID(),mimeType:"image/png",sizeBytes:3,sha256:"a".repeat(64)};
  check(markRow(sub,1,winningToken,"received",[descriptor]).state,"received");
  check(markRow(sub,1,winningToken,"received",[descriptor]).outputs,[descriptor]);
  rejects(mark(sub,1,winningToken,"received",[{...descriptor,sha256:"d".repeat(64)}]),/output-conflict/);
  rejects(mark(sub,1,randomUUID(),"unknown"),/fenced/);
  rejects(mark(sub,1,winningToken,"handoff"),/handoff-unconfirmed/);
  const oldSaved=fixture("kavero-managed");oldSaved.batch=sub.id;oldSaved.outputs=[{...descriptor,outputId:descriptor.id,variant:1}];
  register(oldSaved);check(markRow(sub,1,winningToken,"handoff").save_batch_id,sub.id);
  sql(`set role service_role;select * from public.tombstone_generation_save('${owner}','${sub.id}',null);`);
  check(markRow(sub,1,winningToken,"handoff").save_batch_id,sub.id);
  check(dispatchRow(sub,1,randomUUID()).state,"received");
  const dispatchedBeforeCrash=randomUUID();check(dispatchRow(sub,2,dispatchedBeforeCrash).state,"dispatched");
  // Re-open SQL sessions and reinstall idempotently: no age/lease allows takeover.
  sql(submissionMigration);check(dispatchRow(sub,2,randomUUID()).dispatch_token,dispatchedBeforeCrash);
  sql(`set role service_role;select public.cancel_queued_generation_dispatches('${owner}','${sub.id}','${sub.runner}');`);
  check(dispatchRow(sub,3,randomUUID()).state,"cancelled");
  check(dispatchRow(sub,2,randomUUID()).state,"dispatched");
  rejects(mark(sub,2,dispatchedBeforeCrash,"received",[{...descriptor,dataUrl:"private"}]),/invalid-output/);
  rejects(mark(sub,2,dispatchedBeforeCrash,"received",[descriptor,descriptor]),/invalid-output/);
  for(const role of ["anon","authenticated"]) {
    rejects(`set role ${role};select * from public.generation_submissions;`,/permission denied/);
    rejects(`set role ${role};${regSub(sub)}`,/permission denied/);
    rejects(`set role ${role};${dispatch(sub,1,randomUUID())}`,/permission denied/);
  }
  rejects(`set role service_role;update public.generation_submission_variants set state='queued';`,/permission denied/);
  rejects(`set role service_role;delete from public.generation_submissions;`,/permission denied/);
  const regRace={...sub,id:randomUUID(),key:randomUUID(),runner:randomUUID()};
  const registrations=await Promise.all([connection(`set role service_role;select row_to_json(s) from (${regSub(regRace)}) s;`),connection(`set role service_role;select row_to_json(s) from (${regSub({...regRace,id:randomUUID(),runner:randomUUID()})}) s;`)]);
  check(JSON.parse(registrations[0]).id,JSON.parse(registrations[1]).id);
  sql(`delete from auth.users where id='${other}';`);
  check(sql(`select count(*) from public.generation_submissions where owner_id='${other}'`),"0");
  check(sql(`select count(*) from public.generation_submission_variants where owner_id='${other}'`),"0");
  // R2. Race independent transactions on the actual Gallery link triggers.
  sql(`create table public.canvas_designs(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users on delete cascade,canvas_json text);
      create table public.canvas_pages(like public.canvas_designs including all);`);
  for (const migration of ["202612220001_canvas_gallery_links","202612220002_generation_jobs","202612220003_generation_worker_health"]) {
    sql(readFileSync("supabase/migrations/"+migration+".sql","utf8"));
  }
  const owner2=randomUUID(); sql(`insert into auth.users values('${owner2}')`);
  const publish = () => {
    const item = fixture();
    register(item);
    checkpoint(item,0,ready(item),"finish");
    return item;
  };
  const scene = (item, table, user=owner) => `insert into public.${table}(user_id,canvas_json) values('${user}','{"src":"/api/gallery/images/${item.outputs[0].id}/content"}')`;
  const remove = (item, whole) => `select count(*) from public.tombstone_generation_save('${owner}','${item.batch}',${whole ? "null" : literal(item.outputs[0].id)})`;
  async function raceLink(winner, loser, conflict) {
    let start;
    const signal = new Promise(resolve => { start = resolve; });
    const first = connection(`begin;${winner}; select 'locked'; select pg_sleep(0.45);commit;`,start);
    await Promise.race([signal,first]);
    await Promise.all([first,assert.rejects(connection(loser),conflict)]);
    checks++;
  }
  for (const [table, whole] of [["canvas_designs",false],["canvas_pages",true]]) {
    const kept = publish(), removed = publish();
    rejects(scene(kept,table,owner2),/canvas-gallery-source-unavailable/);
    await raceLink(scene(kept,table),remove(kept,whole),/gallery-image-used-in-canvas/);
    check(state(kept),"saved");
    await raceLink(remove(removed,whole),scene(removed,table),/canvas-gallery-source-unavailable/);
    sql(remove(removed,whole)); // Interrupted cleanup is idempotent.
    check(state(removed),"deleted");
    rejects(scene(removed,table),/canvas-gallery-source-unavailable/);
    check(sql(`select count(*) from public.${table} where user_id='${owner}'`),"1");
  }
  const departing=randomUUID(), neighbor=randomUUID();
  sql(`insert into auth.users values('${departing}'),('${neighbor}');
       insert into generation_worker_health values(true,now()) on conflict(singleton) do update set last_seen=now();`);
  const enqueue = user => `select public.enqueue_generation_job('${user}','request','hash','fixture','{}')`;
  sql(enqueue(departing));sql(enqueue(neighbor));
  const inflight=fixture("google-drive",1,departing);
  register(inflight);
  const lease=ready(inflight);
  sql(`delete from auth.users where id='${departing}'`);
  for (const table of ["generation_jobs","generation_save_batches","generation_save_outputs"]) {
    check(sql(`select count(*) from ${table} where owner_id='${departing}'`),"0");
  }
  rejects(registration(inflight),/foreign key|not-found|owner/i);
  rejects(enqueue(departing),/foreign key|not-found|owner/i);
  rejects(checkpointSQL(inflight,0,lease,"finish"),/not-found|lease|deleted/i);
  check(sql(`select count(*) from generation_jobs where owner_id='${neighbor}' and state='queued'`),"1");
  check(sql(`select count(*) from generated_images where user_id='${departing}'`),"0");
  console.log(`PASS ${checks} isolated save/submission SQL checks, including real dispatch races, immutable receipts, atomic publication, Canvas link races, owner removal and late save rejection.`);
} finally {if(created)docker(["rm","-f",name]);}
