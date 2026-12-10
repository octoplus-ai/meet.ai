import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {adminEmails, disconnectNotice, alertGoogleDisconnected} from '../api/lib/google-alert.js';
import {BOT_SENDER_EMAIL,getRelaySender} from '../api/lib/email.js';

async function googleContext({patchResult}){
  const source=(await readFile(new URL('../api/lib/google.js',import.meta.url),'utf8')).replace(/^import .*;\r?\n/gm,'').replace(/export /g,'')
    .replace('import("./google-alert.js")','loadAlert()');
  const calls=[],alerts=[];
  const context={Date,URLSearchParams,encodeURIComponent,process:{env:{}},AbortSignal:{timeout:()=>'bounded'},console:{error(){},log(){}},
    sb:async(path,options={})=>{calls.push({path,options});return options.method==='PATCH'?patchResult:[{access_token:'old',refresh_token:'dead',expiry:'2020-01-01T00:00:00Z'}];},
    fetch:async()=>({json:async()=>({error:'invalid_grant'})}),
    loadAlert:async()=>({alertGoogleDisconnected:async(id)=>{alerts.push(id);}}),
  };
  vm.createContext(context);vm.runInContext(source,context);
  return {context,calls,alerts};
}

test('a permanently refused refresh token is cleared once and the admins are alerted once',async()=>{
  const {context,calls,alerts}=await googleContext({patchResult:[{user_id:'u1'}]});
  assert.equal(await context.getValidToken('u1'),null);
  const patch=calls.find(c=>c.options.method==='PATCH');
  assert.ok(patch.path.includes('refresh_token=not.is.null'));
  assert.ok(patch.path.includes('expiry=eq.'+encodeURIComponent('2020-01-01T00:00:00Z')),'a fresh sign-in that changed the expiry is never wiped');
  assert.deepEqual(JSON.parse(JSON.stringify(patch.options.body)),{refresh_token:null});
  assert.deepEqual(alerts,['u1']);
});
test('when another request already cleared the token no second alert is sent',async()=>{
  const {context,alerts}=await googleContext({patchResult:[]});
  assert.equal(await context.getValidToken('u1'),null);assert.deepEqual(alerts,[]);
});

test('admin list includes the internal accounts, never the bot mailbox',()=>{
  const list=adminEmails({APP_INTERNAL_EMAILS:` Admin@Example.invalid ,${BOT_SENDER_EMAIL}`});
  assert.ok(list.includes('admin@example.invalid'));assert.equal(list.includes(BOT_SENDER_EMAIL),false);
});
test('bot mailbox notice explains how to reconnect it',()=>{
  const n=disconnectNotice(BOT_SENDER_EMAIL);assert.match(n.text,/inc[oó]gnito/);assert.match(n.text,/perm=full/);
  assert.match(disconnectNotice('user@example.invalid').subject,/user@example\.invalid/);
});

const users={'u-dead':'dead@example.invalid','u-admin':'admin@example.invalid'};
const database=async(path)=>{
  const id=path.match(/id=eq\.([^&]+)/)?.[1];if(id&&path.startsWith('app_users?id='))return users[decodeURIComponent(id)]?[{email:users[decodeURIComponent(id)]}]:[];
  const email=decodeURIComponent(path.match(/email=eq\.([^&]+)/)?.[1]||'');const found=Object.entries(users).find(([,e])=>e===email);return found?[{id:found[0]}]:[];
};
const env={APP_INTERNAL_EMAILS:'admin@example.invalid'};
const quiet={log(){},error(){}};
test('alert goes through SMTP when it is configured',async()=>{
  const mails=[];const r=await alertGoogleDisconnected('u-dead',{database,env,logger:quiet,smtp:async(m)=>{mails.push(m);return{ok:true};},gmail:async()=>{throw new Error('not used');}});
  assert.equal(r.via,'smtp');assert.ok(mails[0].to.includes('admin@example.invalid'));assert.match(mails[0].subject,/dead@example\.invalid/);
});
test('without SMTP each admin gets it from their own Gmail',async()=>{
  const sent=[];const r=await alertGoogleDisconnected('u-dead',{database,env,logger:quiet,smtp:async()=>({ok:false,error:'email_not_configured'}),
    tokenFor:async(id)=>id==='u-admin'?'admin-token':null,gmail:async(token,m)=>{sent.push([token,m.to,m.fromAddress]);return{ok:true};}});
  assert.equal(r.via,'gmail');assert.deepEqual(sent,[['admin-token','admin@example.invalid','admin@example.invalid']]);
});
test('alert never throws',async()=>{
  const r=await alertGoogleDisconnected('u-dead',{database:async()=>{throw new Error('db down');},env,logger:quiet});assert.equal(r.sent,0);
});

test('relay sender picks the first admin whose Gmail can send',async()=>{
  const env={APP_INTERNAL_EMAILS:'nogmail@example.invalid,admin@example.invalid'};
  const ids={'nogmail@example.invalid':'u-no','admin@example.invalid':'u-admin'};
  const database=async(path)=>{
    const email=decodeURIComponent(path.match(/email=ilike\.([^&]+)/)?.[1]||'');if(email)return ids[email]?[{id:ids[email],email}]:[];
    const id=path.match(/user_id=eq\.([^&]+)/)?.[1];return [{scope:id==='u-admin'?'openid https://www.googleapis.com/auth/gmail.send':'openid'}];
  };
  const relay=await getRelaySender({},{database,env,tokenFor:async(id)=>id+'-token'});
  assert.deepEqual(relay,{token:'u-admin-token',fromAddress:'admin@example.invalid'});
  assert.equal(await getRelaySender({},{database,env,tokenFor:async()=>null}),null);
});
