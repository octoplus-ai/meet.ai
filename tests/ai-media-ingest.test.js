import test, { beforeEach, after } from "node:test";
import assert from "node:assert/strict";
process.env.SUPABASE_URL="https://media.db.test";
process.env.SUPABASE_SERVICE_ROLE_KEY="test-service";
process.env.BOT_INGEST_SECRET="test-bot";
process.env.ANTHROPIC_API_KEY="test-ai";
process.env.AI_DAILY_BUDGET_UNITS="1000";
process.env.AI_USER_DAILY_BUDGET_UNITS="1000";
const { default: ingest } = await import("../api/media/ingest.js");
const originalFetch = globalThis.fetch;
after(()=>{ globalThis.fetch=originalFetch; });
const json=(body,status=200)=>new Response(JSON.stringify(body),{status});
const response=()=>({statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}});
const payload={meetingId:"m1",recordingUrl:"r2:private/u1/m1/recording.mp4",durationMin:1,turns:[{t:"00:00",speaker:"Ana",text:"The source transcript must survive provider failures."}]};
const request=(body=payload,auth="secret")=>({method:"POST",headers:auth==="secret"?{"x-bot-ingest-secret":"test-bot"}:auth==="session"?{cookie:"om_session=test"}:{},body});
let state;
beforeEach(()=>{
  state={meeting:{id:"m1",user_id:"u1",status:"processing",capture_mode:"media_api",stage_info:{},notified_at:"already-notified"},email:"santiago@octoplusteam.com",report:{summary:"previous summary",coaching:{keep:true}},calls:[],providerCalls:0,providerStatus:200};
  globalThis.fetch=async(input,options={})=>{
    const url=new URL(input),body=options.body?JSON.parse(options.body):{},name=url.pathname.split("/").at(-1);
    state.calls.push({name,method:options.method||"GET",body});
    if(url.hostname==="api.anthropic.com"){
      state.providerCalls++;
      assert.match(state.report.transcript,/source transcript/);
      assert.equal(state.meeting.recording_url,payload.recordingUrl);
      if(state.deleteDuringProvider) state.meeting.stage_info={deletion:{pending:true}};
      return state.providerStatus===200?json({content:[{type:"text",text:JSON.stringify({summary:"Completed report",participants:[{name:"Ana"}]})}]}):json({error:{message:"PRIVATE_PROVIDER_DETAIL"}},state.providerStatus);
    }
    assert.equal(url.hostname,"media.db.test","no real services are allowed");
    if(name==="sessions")return json([{user_id:"u1"}]);
    if(name==="app_users")return json([{id:"u1",email:state.email}]);
    if(name==="meetings"){
      assert.equal(options.method,"GET","all mutations must use the guarded transaction");
      if(url.searchParams.get("user_id")&&url.searchParams.get("user_id")!==`eq.${state.meeting.user_id}`)return json([]);
      return json([state.meeting]);
    }
    if(name==="ai_take_budget")return json(state.budgetDenied?{ok:false,error:"budget_exhausted"}:{ok:true});
    if(name==="ai_save_media_report"){
      if(state.meeting.status==="skipped"||state.meeting.stage_info?.deletion)return json({ok:false});
      if(state.persistenceFailure&&body.p_report?.summary)return json({error:"PRIVATE_DB_DETAIL"},500);
      if(body.p_report)state.report={...state.report,...body.p_report};
      Object.assign(state.meeting,body.p_patch||{});return json({ok:true});
    }
    throw new Error(`Unexpected request ${name}`);
  };
});
async function run(body=payload,auth="secret"){const res=response();await ingest(request(body,auth),res);return res;}

test("anonymous, foreign-owner sessions and revoked-owner worker callbacks never reach AI",async()=>{
  assert.equal((await run(payload,"none")).statusCode,401);
  state.meeting.user_id="u2";
  assert.equal((await run(payload,"session")).statusCode,404);
  state.meeting.user_id="u1";state.email="removed@example.invalid";
  assert.equal((await run()).statusCode,403);
  assert.equal(state.providerCalls,0);
});
test("session and secret delivery both persist source before provider and finalize without DELETE",async()=>{
  for(const auth of ["session","secret"]){
    state.meeting.status="processing";
    const result=await run(payload,auth);
    assert.equal(result.statusCode,200);assert.equal(result.body.ok,true);assert.equal(state.meeting.status,"done");
  }
  assert.equal(state.providerCalls,2);
  assert.ok(state.calls.every(c=>c.method!=="DELETE"));
  assert.equal(state.report.summary,"Completed report");
});
test("foreign recording keys, public URLs and malformed turns fail before paid work",async()=>{
  for(const recordingUrl of ["r2:private/u2/m1/recording.mp4","https://public.example/video.mp4"]){assert.equal((await run({...payload,recordingUrl})).statusCode,400);}
  assert.equal((await run({...payload,turns:[null]})).statusCode,400);
  assert.equal(state.providerCalls,0);assert.equal(state.meeting.recording_url,undefined);
});
test("provider, budget and persistence failures keep both media and the previous usable report",async()=>{
  state.providerStatus=401;
  let result=await run();assert.equal(result.statusCode,503);assert.equal(state.report.summary,"previous summary");assert.match(state.report.transcript,/source transcript/);
  assert.equal(state.meeting.recording_url,payload.recordingUrl);assert.doesNotMatch(JSON.stringify(result.body),/PRIVATE/);
  state.providerStatus=200;state.budgetDenied=true;
  result=await run();assert.equal(result.body.error,"budget_exhausted");assert.equal(state.providerCalls,1);
  state.budgetDenied=false;state.persistenceFailure=true;
  result=await run();assert.equal(result.statusCode,503);assert.equal(state.report.summary,"previous summary");assert.doesNotMatch(JSON.stringify(result.body),/PRIVATE/);
});
test("deletion before or during generation cannot resurrect status or replace an existing report",async()=>{
  state.meeting.status="skipped";
  assert.equal((await run()).statusCode,409);assert.equal(state.providerCalls,0);
  state.meeting.status="processing";state.deleteDuringProvider=true;
  assert.equal((await run()).statusCode,409);assert.equal(state.report.summary,"previous summary");assert.equal(state.meeting.status,"processing");
});
test("ASR failure preserves recording without echoing provider details or calling AI",async()=>{
  const result=await run({...payload,turns:[],asrError:"PRIVATE_PROVIDER_DETAIL"});
  assert.equal(result.statusCode,200);assert.equal(result.body.ok,false);assert.equal(state.meeting.status,"error");
  assert.equal(state.meeting.recording_url,payload.recordingUrl);assert.equal(state.providerCalls,0);assert.doesNotMatch(state.meeting.error,/PRIVATE/);
});
