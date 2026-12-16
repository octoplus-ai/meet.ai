import test, {before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createMeetingNotifier,smtpBackup} from '../api/lib/notifications.js';
import {PARTIAL_CAPTURE_NOTICES} from '../api/lib/capture-integrity.js';
import {notificationDatabase,notificationRest,seedNotifications,ids} from './helpers/notification-db.mjs';
let db,rest;
before(async()=>{db=await notificationDatabase();rest=notificationRest(db);});after(async()=>{await db?.close();});beforeEach(async()=>seedNotifications(db));
const meeting={id:ids.meeting,user_id:ids.user};
const rows=async()=> (await db.query('select * from meeting_notification_deliveries order by recipient')).rows;
const ready=()=>db.query("update meeting_notification_deliveries set next_attempt_at=now()-interval '1 second' where status='retry'");
function fixture({send,ownerToken,botSender,database,backup,relay}={}){
  const sent=[];const notifier=createMeetingNotifier({database:database||rest,ownerToken:ownerToken||(async()=> 'owner-token'),botSender:botSender||(async()=>null),
    backupReady:()=>!!backup,relaySender:async()=>relay||null,backup:async(message)=>{sent.push({token:'smtp',to:message.to,from:null});return backup(message);},
    token:()=>randomUUID().replaceAll('-',''),logger:{log(){},error(){}},
    send:async(token,message)=>{sent.push({token,to:message.to,from:message.fromAddress});return send?send(token,message):{ok:true,status:200,id:'gmail-fixture'};},
  });return{sent,...notifier};
}
test('unavailable Gmail leaves durable retry instead of claiming a recap as sent',async()=>{
  const offline=fixture({ownerToken:async()=>null});await offline.notify(meeting);assert.equal(offline.sent.length,0);
  assert.equal((await rows())[0].status,'retry');assert.equal((await rows())[0].error_code,'no_sender');assert.equal((await db.query('select notified_at from meetings')).rows[0].notified_at,null);
  await ready();const online=fixture();await online.drain();assert.equal(online.sent.length,1);assert.equal((await rows())[0].status,'sent');assert.ok((await db.query('select notified_at from meetings')).rows[0].notified_at);
});
test('partial success retries only rejected recipients, and report links exist before sending',async()=>{
  await seedNotifications(db,{attendees:[{email:'guest@example.invalid',responseStatus:'accepted'}]});
  const first=fixture({send:async(_token,message)=>{const stored=(await db.query('select shares from meetings')).rows[0].shares;assert.ok(stored.some(x=>x.email===message.to&&x.token));return message.to.startsWith('guest')?{ok:false,status:429,error:'send_failed'}:{ok:true,status:200,id:'accepted-owner'};}});
  await first.notify(meeting);assert.equal(first.sent.length,2);assert.deepEqual((await rows()).map(x=>[x.recipient,x.status]),[['guest@example.invalid','retry'],['owner@example.invalid','sent']]);
  await ready();const second=fixture();await second.notify(meeting);assert.deepEqual(second.sent.map(x=>x.to),['guest@example.invalid']);assert.ok((await db.query('select notified_at from meetings')).rows[0].notified_at);
});
test('concurrent report callbacks enqueue once and only one lease can send each recipient',async()=>{
  const f=fixture();await Promise.all([f.notify(meeting),f.notify(meeting),f.notify(meeting)]);assert.equal(f.sent.length,1);assert.equal((await rows()).length,1);
  await f.drain();assert.equal(f.sent.length,1);
});
test('explicit bot authentication rejection can fall back to owner Gmail',async()=>{
  const f=fixture({botSender:async()=>({token:'bot-token',fromAddress:'bot@example.invalid'}),send:async(token)=>token==='bot-token'?{ok:false,status:403,error:'needScope'}:{ok:true,status:200,id:'owner-message'}});
  await f.notify(meeting);assert.deepEqual(f.sent.map(x=>x.token),['bot-token','owner-token']);assert.equal((await rows())[0].status,'sent');
});
test('ambiguous network sends never fall back or automatically resend',async()=>{
  const f=fixture({botSender:async()=>({token:'bot-token',fromAddress:'bot@example.invalid'}),send:async()=>({ok:false,error:'send_outcome_unknown',uncertain:true})});
  await f.notify(meeting);await f.notify(meeting);await f.drain();assert.equal(f.sent.length,1);assert.equal((await rows())[0].status,'uncertain');assert.equal((await db.query('select notified_at from meetings')).rows[0].notified_at,null);
});
test('lost delivery acknowledgement stays uncertain instead of duplicating accepted mail',async()=>{
  let rejected=false;const f=fixture({database:async(path,options)=>{if(path==='rpc/finish_meeting_notification'&&options.body.p_status==='sent'&&!rejected){rejected=true;throw new Error('db unavailable');}return rest(path,options);}});
  await f.notify(meeting);await f.notify(meeting);assert.equal(f.sent.length,1);assert.equal((await rows())[0].status,'uncertain');
});
test('expired sending lease is marked uncertain and cannot be reclaimed automatically',async()=>{
  await rest('rpc/enqueue_meeting_notifications',{body:{p_meeting_id:ids.meeting,p_user_id:ids.user,p_targets:[{kind:'email',recipient:'owner@example.invalid',token:'a'.repeat(32),magic:'b'.repeat(32)}]}});
  const job=(await rows())[0];await rest('rpc/claim_meeting_notification',{body:{p_id:job.id,p_lease:randomUUID()}});await db.query("update meeting_notification_deliveries set lease_until=now()-interval '1 second'");
  const f=fixture();await f.drain();assert.equal(f.sent.length,0);assert.equal((await rows())[0].status,'uncertain');
});
test('old notified timestamps are not replayed and unfinished reports never queue',async()=>{
  await seedNotifications(db,{notified:true});const f=fixture();await f.notify(meeting);assert.equal((await rows()).length,0);assert.equal(f.sent.length,0);
  await seedNotifications(db,{report:false});await f.notify(meeting);assert.equal((await rows()).length,0);
  await db.query("update meetings set status='recording'");await f.notify(meeting);assert.equal((await rows()).length,0);
});
test('participant preference changes and revoked shares cancel unsent deliveries',async()=>{
  await seedNotifications(db,{attendees:[{email:'guest@example.invalid'}]});const offline=fixture({ownerToken:async()=>null});await offline.notify(meeting);await ready();
  await db.query('update app_users set sharing_prefs=$1 where id=$2',[{autoRecap:false},ids.user]);await db.query("update meetings set shares='[]'");
  const f=fixture();await f.drain({limit:10});assert.equal(f.sent.length,0);assert.equal((await rows()).every(x=>x.status==='cancelled'),true);
});
test('delivery table and RPCs are inaccessible to browser roles',async()=>{
  for(const role of ['anon','authenticated']){
    const privileges=await db.query("select has_table_privilege($1,'meeting_notification_deliveries','select') t,has_function_privilege($1,'enqueue_meeting_notifications(uuid,uuid,jsonb)','execute') enqueue,has_function_privilege($1,'claim_meeting_notification(uuid,uuid)','execute') claim,has_function_privilege($1,'finish_meeting_notification(uuid,uuid,text,text,text)','execute') finish",[role]);
    assert.deepEqual(privileges.rows[0],{t:false,enqueue:false,claim:false,finish:false});
  }
});

test('recap automatically includes the partial-capture notice from persisted metadata',async()=>{
  await db.query('update meetings set stage_info=$1 where id=$2',[{captureInterrupted:true,recovery:{fullMeetingRecovered:false},languageCode:'es'},ids.meeting]);
  const summaries=[];
  const notifier=createMeetingNotifier({database:rest,ownerToken:async()=> 'owner-token',botSender:async()=>null,backupReady:()=>false,relaySender:async()=>null,
    token:()=>randomUUID().replaceAll('-',''),logger:{log(){},error(){}},
    render:content=>{summaries.push(content.summary);return{subject:'Fixture',text:content.summary,html:content.summary};},
    send:async()=>({ok:true,status:200,id:'fixture-message'}),
  });
  await notifier.notify(meeting);
  assert.deepEqual(summaries,[PARTIAL_CAPTURE_NOTICES.es+'\n\nActual captured discussion']);
});
test('by default the recap reaches only the owner; "my company" adds colleagues; external needs its own choice',async()=>{
  const attendees=[{email:'colleague@example.invalid',responseStatus:'accepted'},{email:'client@client.invalid',responseStatus:'accepted'}];
  await seedNotifications(db,{autoRecap:null,attendees});
  const byDefault=fixture();await byDefault.notify(meeting);assert.deepEqual(byDefault.sent.map(x=>x.to),['owner@example.invalid']);
  await seedNotifications(db,{attendees});await db.query('update app_users set sharing_prefs=$1 where id=$2',[{shareLevel:'org'},ids.user]);
  const company=fixture();await company.notify(meeting);assert.deepEqual(company.sent.map(x=>x.to).sort(),['colleague@example.invalid','owner@example.invalid']);
  await seedNotifications(db,{attendees});
  const legacyOn=fixture();await legacyOn.notify(meeting);assert.deepEqual(legacyOn.sent.map(x=>x.to).sort(),['colleague@example.invalid','owner@example.invalid'],'explicit older Meeting Reports on');
  await seedNotifications(db,{attendees});await db.query('update app_users set sharing_prefs=$1 where id=$2',[{autoRecap:true,externalAccess:true},ids.user]);
  const withExternal=fixture();await withExternal.notify(meeting);assert.deepEqual(withExternal.sent.map(x=>x.to).sort(),['client@client.invalid','colleague@example.invalid','owner@example.invalid']);
  await seedNotifications(db,{attendees});await db.query('update app_users set sharing_prefs=$1 where id=$2',[{internalAccess:false},ids.user]);
  const noInternal=fixture();await noInternal.notify(meeting);assert.deepEqual(noInternal.sent.map(x=>x.to),['owner@example.invalid']);
  await seedNotifications(db,{autoRecap:false,attendees});
  const off=fixture();await off.notify(meeting);assert.deepEqual(off.sent.map(x=>x.to),['owner@example.invalid']);
});
test('the company lookup runs only for attendee recaps, and its failure never costs the owner email or the pushes',async()=>{
  const attendees=[{email:'colleague@example.invalid',responseStatus:'accepted'}];
  const run=async(prefs,orgs=null)=>{
    await seedNotifications(db,{attendees,integrations:{hook:{autoPush:true,url:'https://hooks.example.invalid/x'}}});
    await db.query('update app_users set sharing_prefs=$1,org_id=$2 where id=$3',[prefs,randomUUID(),ids.user]);
    const orgQueries=[],sent=[],pushed=[];
    const database=async(path,options)=>{if(path.startsWith('organizations?')){orgQueries.push(path);if(orgs)return orgs(path);throw new Error('db unavailable');}return rest(path,options);};
    const f=createMeetingNotifier({database,ownerToken:async()=>'owner-token',botSender:async()=>null,backupReady:()=>false,relaySender:async()=>null,
      token:()=>randomUUID().replaceAll('-',''),logger:{log(){},error(){}},push:async(name)=>{pushed.push(name);return{ok:true,id:'push'};},
      send:async(_token,message)=>{sent.push(message.to);return{ok:true,status:200,id:'gmail-fixture'};}});
    await f.notify(meeting);
    return{orgQueries,sent,pushed};
  };
  const onlyMe=await run({shareLevel:'me'});
  assert.deepEqual(onlyMe.orgQueries,[],'no attendee recaps: the company is not even looked up');
  assert.deepEqual(onlyMe.sent,['owner@example.invalid']);assert.deepEqual(onlyMe.pushed,['hook']);
  const broken=await run({shareLevel:'org'});
  assert.equal(broken.orgQueries.length,1);
  assert.deepEqual(broken.sent,['owner@example.invalid'],'attendees left out, the owner still gets theirs');
  assert.deepEqual(broken.pushed,['hook'],'integration pushes still go');
  // Before the settings migration (42703 on the settings column) the company still counts, without a policy.
  const early=await run({shareLevel:'org'},(path)=>{if(path.includes('settings'))throw Object.assign(new Error('Supabase 400: 42703'),{code:'42703',status:400});return[{id:'o',domains:['example.invalid']}];});
  assert.equal(early.orgQueries.length,4,'queue and the colleague delivery: each tries with settings, then without');
  assert.deepEqual(early.sent.sort(),['colleague@example.invalid','owner@example.invalid']);
});
test('turning external access off stops external recaps that were already queued',async()=>{
  await seedNotifications(db,{attendees:[{email:'client@client.invalid'}]});await db.query('update app_users set sharing_prefs=$1 where id=$2',[{autoRecap:true,externalAccess:true},ids.user]);
  const offline=fixture({ownerToken:async()=>null});await offline.notify(meeting);await ready();
  await db.query('update app_users set sharing_prefs=$1 where id=$2',[{autoRecap:true,externalAccess:false},ids.user]);
  const f=fixture();await f.drain({limit:10});assert.deepEqual(f.sent.map(x=>x.to),['owner@example.invalid']);
  assert.deepEqual((await rows()).map(x=>[x.recipient,x.status]),[['client@client.invalid','cancelled'],['owner@example.invalid','sent']]);
});

test('with no Gmail sender the SMTP backup delivers instead of waiting for a reconnect',async()=>{
  const f=fixture({ownerToken:async()=>null,backup:async()=>({ok:true,status:250,id:'smtp-1'})});
  await f.notify(meeting);assert.deepEqual(f.sent.map(x=>x.token),['smtp']);
  const row=(await rows())[0];assert.equal(row.status,'sent');assert.equal(row.provider_message_id,'smtp-1');
});
test('SMTP backup runs only after every Gmail sender explicitly refused',async()=>{
  const f=fixture({botSender:async()=>({token:'bot-token',fromAddress:'bot@example.invalid'}),send:async()=>({ok:false,status:403,error:'needScope'}),backup:async()=>({ok:true,status:250,id:'smtp-2'})});
  await f.notify(meeting);assert.deepEqual(f.sent.map(x=>x.token),['bot-token','owner-token','smtp']);assert.equal((await rows())[0].status,'sent');
});
test('an uncertain Gmail send never falls back to SMTP',async()=>{
  const f=fixture({send:async()=>({ok:false,error:'send_outcome_unknown',uncertain:true}),backup:async()=>({ok:true,status:250,id:'smtp-3'})});
  await f.notify(meeting);assert.deepEqual(f.sent.map(x=>x.token),['owner-token']);assert.equal((await rows())[0].status,'uncertain');
});
test('a Gmail success never also sends through SMTP',async()=>{
  const f=fixture({backup:async()=>({ok:true,status:250,id:'smtp-4'})});
  await f.notify(meeting);assert.deepEqual(f.sent.map(x=>x.token),['owner-token']);
});
test('SMTP results map to retry only when the server refused before taking the message',async()=>{
  const msg={to:'a@example.invalid',subject:'s',html:'h',text:'t'};
  assert.deepEqual(await smtpBackup(msg,{mail:async()=>({ok:true,id:'<x>'})}),{ok:true,status:250,id:'<x>'});
  assert.equal((await smtpBackup(msg,{mail:async()=>({ok:false,code:'EAUTH'})})).status,550);
  const unknown=await smtpBackup(msg,{mail:async()=>({ok:false,code:'ETIMEDOUT'})});assert.equal(unknown.uncertain,true);assert.equal(unknown.status,undefined);
});
test('when the bot mailbox and the owner Gmail refuse, an admin Gmail delivers as OctoMeet AI',async()=>{
  const msgs=[];
  const f=fixture({botSender:async()=>({token:'bot-token',fromAddress:'bot@example.invalid'}),relay:{token:'admin-token',fromAddress:'admin@example.invalid'},
    send:async(token,m)=>{msgs.push(m);return token==='admin-token'?{ok:true,status:200,id:'admin-msg'}:{ok:false,status:403,error:'needScope'};}});
  await f.notify(meeting);assert.deepEqual(f.sent.map(x=>x.token),['bot-token','owner-token','admin-token']);
  const last=msgs.at(-1);assert.equal(last.fromAddress,'admin@example.invalid');assert.equal(last.fromName,'OctoMeet AI');assert.equal(last.replyTo,'owner@example.invalid');assert.equal(last.to,'owner@example.invalid');
  const row=(await rows())[0];assert.equal(row.status,'sent');assert.equal(row.provider_message_id,'admin-msg');
});
test('the admin Gmail is never tried after an uncertain or quota failure',async()=>{
  const f=fixture({relay:{token:'admin-token',fromAddress:'admin@example.invalid'},send:async(token)=>token==='owner-token'?{ok:false,status:429,error:'send_failed'}:{ok:true,status:200}});
  await f.notify(meeting);assert.deepEqual(f.sent.map(x=>x.token),['owner-token']);assert.equal((await rows())[0].status,'retry');
});
test('SMTP backup comes before the admin Gmail, which only covers an explicit SMTP refusal',async()=>{
  const f=fixture({ownerToken:async()=>null,relay:{token:'admin-token',fromAddress:'admin@example.invalid'},backup:async()=>({ok:false,status:550,error:'smtp_rejected'})});
  await f.notify(meeting);assert.deepEqual(f.sent.map(x=>x.token),['smtp','admin-token']);assert.equal((await rows())[0].status,'sent');
});
