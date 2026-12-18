import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=p=>fs.readFileSync(new URL('../../'+p,import.meta.url),'utf8');
const bundle=JSON.parse(read('p5c/review/draft-review.json'));
const run=(code,obj,others={})=>new Function('$input','$',code)({first:()=>({json:obj}),all:()=>[{json:obj}]},n=>({first:()=>({json:others[n]}),isExecuted:n in others}))[0].json;
const src=f=>read('p2/api-command/src/'+f+'.js');
const id='11111111-1111-4111-8111-111111111111';
const request={command:'notifications.markRead',args:{notificationId:id},user:'fake',is_test:true,idempotencyKey:id};
test('one owner-scoped command rejects malformed IDs, mass update and missing key',()=>{
 const send=body=>run(src('route'),{body},{Webhook:{}});
 const r=send(request);assert.equal(r.route,'markRead');assert.equal(r.user_id,'owner');assert.equal(r.is_test,undefined);
 for(const args of [{},{notificationId:'xx'},{notificationId:id,user_id:'test'}])assert.equal(send({...request,args}).status,400);
 assert.equal(send({...request,idempotencyKey:null}).status,400);
 const sql=read('p2/api-command/src/mark_read.sql');
 assert.match(sql,/coalesce\(read_at, now\(\)\)/);assert.match(sql,/user_id = \$2 AND NOT is_test/);
});
test('only confirmed update is reported as applied',()=>{
 const Route=run(src('route'),request);
 for(const [row,status] of [[{},404],[{error:true},503],[{id},503],[{id,read_at:'2026-12-15T15:30:00Z'},200]]){
 const r=run(src('finish'),row,{Route});assert.equal(r.status,status);assert.equal(!!r.body.verified,status===200)}
});
test('no briefing is distinct from a corrupt briefing',()=>{
 const code=read('p1/api-read/src/shape_today.js');
 for(const briefing of [null,{},'null','malformed',[]])assert.equal(run(code,{briefing},{Route:{}}).status,503);
 assert.equal(run(code,{},{Route:{}}).body.data,null);
});
test('reservation, quiet time, collision and recheck never route directly to SMTP',()=>{
 const ops=bundle.changes.sub_send_message;
 const check=ops.find(x=>x.node?.name==='Recheck').node.parameters.jsCode;
 const execute=r=>run(check,{id,status:'sending',slot:'morning',thread_key:'this',unsolicited:true,is_test:false,sent_today:[],...r},{Prepare:{mode:'new'}});
 assert.equal(execute({}).action,'send');
 assert.equal(execute({sent_today:[1,2,3].map(thread_key=>({thread_key}))}).status,'held_budget');
 assert.equal(execute({priority:'blocking',quiet_until:'2099-01-01T00:00:00Z'}).status,'held_quiet');
 for(const bad of [{status:'sent'},{id:null},{sent_today:null},{quiet_until:'invalid'}]) assert.throws(()=>execute(bad));
 assert.doesNotThrow(()=>execute({is_test:true}));   // test rows still flow (5B tests)
 assert.match(ops.find(x=>x.nodeName==='Mark sending'&&x.path==='/query').value,/WHERE id = \$1::uuid AND \(status = 'queued'.*release_after <= now/);assert.doesNotMatch(ops.find(x=>x.nodeName==='Mark sending'&&x.path==='/query').value,/NOT is_test/);
 assert.ok(ops.some(x=>x.nodeName==='Mark sending'&&x.settings?.alwaysOutputData===true));
 const record=ops.find(x=>x.nodeName==='Record delivery').value;
 assert.match(record,/status = 'sending'/);assert.match(record,/FROM marked CROSS JOIN/);
 assert.match(ops[0].value,/s.status = 'sending' AND greatest\(s.created_at, coalesce\(s.release_after, s.created_at\)\) > now\(\) - interval '1 day'\) OR EXISTS/);
});
test('mixed live delivery and tracking failure are partial, malformed counters fail closed',()=>{
 const apply=body=>run(read('p5b/src/03_finish.js'),{},{Decide:{},'Send push':{statusCode:200,body}}).status;
 const result={devices:2,sent:1,failed:1,revoked:0};
 assert.equal(apply(result),'partial');assert.equal(apply({...result,failed:0,sent:2,trackingFailed:true}),'partial');
 assert.equal(apply({...result,failed:0}),'failed');
});
test('mail excludes free text that could quote a private item and unknown privacy rewards',()=>{
 const briefing={title:'Date',capacity:{label:'Unknown'},load:{label:'Unknown'},top:[{task:{ref:{title:'Visible',private:false}},reason:'SECRET'}],deferred:[],observation:'SECRET',reward:{label:'SECRET'}};
 const mail=run(read('p5/src/11_briefing_message.js'),{}, {'Assemble briefing':{briefing}});
 assert.doesNotMatch(mail.email_text,/SECRET/);assert.match(mail.email_text,/Visible/);
});
test('wording changes distinguish overdue and scheduled with precise counts',()=>{
 const [rule,marked]=bundle.changes['05_daily_briefing'][0].replaceExactlyOnce.map(x=>x[1]);
 assert.match(rule,/how many tasks it unblocks/);assert.match(marked,/overdue since/);assert.match(marked,/scheduled today/);
});
test('review changes contain syntactically valid JS and no bound credentials',()=>{
 for(const op of Object.values(bundle.changes).flat()){
 const src=op.path==='/jsCode'?op.value:op.node?.parameters?.jsCode;
 if(src)new Function('$input','$',src);
 assert.ok(!op.node?.credentials);
 }
});

import vm from 'node:vm';
function worker(){
 const handlers={},calls=[],alerts=[];
 const scope='https://demo.example/';
 const self={location:{origin:'https://demo.example'},registration:{scope,showNotification:async(...a)=>alerts.push(a)},clients:{claim(){}},addEventListener:(name,f)=>handlers[name]=f,skipWaiting:()=>calls.push('skip')};
 vm.runInNewContext(read('p5c/lifeos-pwa/sw.js'),{URL,self,fetch:(...a)=>{calls.push(a);return Promise.resolve()},caches:{keys:async()=>['future-self-shell-0.5.0','future-self-shell-0.8.0','other'],delete:async k=>calls.push(k)}});
 return {handlers,calls,alerts}
}
test('SW excludes all API data, preserves unrelated caches and accepts explicit upgrade',async()=>{
 const {handlers,calls}=worker();
 for(const path of ['/api/v1/session','/api/v1/views/today','/api/v1/views/notifications','/api/v1/push/subscriptions'])
 handlers.fetch({request:{url:'https://demo.example'+path,method:'GET'},respondWith(){assert.fail('API intercepted')}});
 let job;handlers.activate({waitUntil:p=>job=p});await job;
 assert.deepEqual(calls,['future-self-shell-0.5.0']);handlers.message({data:{type:'SKIP_WAITING'}});assert.equal(calls.at(-1),'skip');
});
test('SW accepts generic text only and cannot resubscribe on removal',async()=>{
 const {handlers,calls,alerts}=worker();
 let job;const waitUntil=p=>job=p;
 for(const body of ['private title','Your briefing is ready']){
 handlers.push({data:{json:()=>({title:'private title',body})},waitUntil});await job}
 assert.doesNotMatch(JSON.stringify(alerts),/private title/);assert.equal(alerts[1][1].body,'Your briefing is ready');
 handlers.pushsubscriptionchange({oldSubscription:{options:{applicationServerKey:'key'}},newSubscription:null,waitUntil});await job;assert.equal(calls.length,0)
});

test('schema catalog resolves local references and constrains absent Today and gateway push',()=>{
 const schema=name=>JSON.parse(read('p5c/schemas/v1/'+name+'.json'));
 const dir=new URL('../schemas/v1/',import.meta.url);
 function verify(x){
  if(!x||typeof x!=='object')return;
  if(x.pattern)new RegExp(x.pattern,'u');
  if(x.$ref){
   const [filename,fragment]=x.$ref.split('#');let p=JSON.parse(fs.readFileSync(new URL(filename,dir),'utf8'));
   if(fragment)for(const segment of fragment.slice(1).split('/'))p=p[segment];
   assert.ok(p,x.$ref);
  }
  for(const v of Object.values(x))verify(v)
 }
 for(const filename of fs.readdirSync(dir))verify(JSON.parse(fs.readFileSync(new URL(filename,dir),'utf8')));
 assert.equal(schema('envelope').then.properties.resource.const,'today');
 assert.equal(schema('session').else.properties.push.const,null);
 // 1.6: one if/then per command with fixed args (markRead, review.answer, task.logMinutes)
 for(const rule of schema('command-request').allOf)assert.equal(rule.then.properties.args.additionalProperties,false);
 assert.deepEqual(schema('command-request').allOf.map(r=>r.if.properties.command.const),['notifications.markRead','review.answer','task.logMinutes']);
});
