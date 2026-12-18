import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEnvelope, createApiClient } from '../src/api.js';
import { createFakeBackend } from '../src/fakebackend.js';
import * as V from '../src/views.js';
const today = '2026-12-15';
const noBriefing = {schemaVersion:'1.0',resource:'today',data:null,warnings:[{code:'no_briefing',message:'No briefing yet today. It is made at 06:30.'}]};
test('Today before 06:30 is a valid no-briefing response, not a client error',async()=>{
  assert.equal(checkEnvelope(noBriefing,'views/today'),noBriefing);
  const client = createApiClient({fetchImpl:async()=>new Response(JSON.stringify(noBriefing),{status:200})});
  assert.equal((await client.read('views/today')).data,null);
  assert.throws(()=>checkEnvelope({...noBriefing,warnings:[]},'views/today'));
  assert.throws(()=>checkEnvelope(noBriefing,'views/goals'));
});
function state(){const b=createFakeBackend({today});const session=b.session();const view=(r,p={})=>({status:'ready',env:b.read(r,p).body});return {b,state:{session,views:{today:view('views/today'),'tasks:today':view('views/tasks',{scheduledFor:today}),decisions:view('views/decisions'),inbox:view('views/inbox'),notifications:view('views/notifications')}},ctx:{features:session.features,tz:'Europe/London',longDate:'Tuesday 15 December',can:()=>true,busy:()=>false,push:{state:'off'}}};}
test('Today renders briefing, reasons, and scheduled task action',()=>{const x=state();const html=V.todayView(x.state,x.ctx);assert.match(html,/Today’s plan/);assert.match(html,/Not today/);assert.match(html,/data-action="task-complete"/);assert.match(html,/Write the reminder scheduling rules/);});
test('no briefing preserves scheduled tasks and displays warning',()=>{const x=state();x.state.views.today.env=noBriefing;const h=V.todayView(x.state,x.ctx);assert.match(h,/No briefing yet today/);assert.match(h,/Write the reminder scheduling rules/);});
test('Notifications shows fixed summaries, routes and device controls',()=>{const x=state();const h=V.notificationsView(x.state,x.ctx);assert.match(h,/Your briefing is ready/);assert.match(h,/Sent by email and push/);assert.match(h,/href="#today"/);assert.match(h,/data-action="push-on"/);assert.match(V.pushPanel({...x.ctx,push:{state:'on'}}),/data-action="push-off"/);});

test('read control is scoped by feature and updates only selected synthetic row',()=>{
 const x=state(),n=x.state.views.notifications.env.data.notifications.find(n=>!n.read);
 assert.ok(n);
 assert.match(V.notificationsView(x.state,x.ctx),/data-action="notification-read"/);
 assert.doesNotMatch(V.notificationsView(x.state,{...x.ctx,can:()=>false}),/notification-read/);
 const cmd={command:'notifications.markRead',args:{notificationId:n.id}};
 assert.equal(x.b.command(cmd,'first').body.status,'applied');
 const rows=()=>x.b.read('views/notifications').body.data;
 const timestamp=rows().notifications.find(r=>r.id===n.id).readAt;
 assert.ok(timestamp);assert.equal(rows().unreadCount,x.state.views.notifications.env.data.unreadCount-1);
 x.b.command(cmd,'retry');assert.equal(rows().notifications.find(r=>r.id===n.id).readAt,timestamp);
});
test('quiet banner stays visible without items and unavailable devices have no activation control',()=>{
 const x=state();x.state.views.notifications.env.data={notifications:[],quietUntil:'2026-12-19T08:00:00Z'};
 assert.match(V.notificationsView(x.state,x.ctx),/Quiet until/);
 for(const state of ['unsupported','denied','unavailable'])assert.doesNotMatch(V.pushPanel({...x.ctx,push:{state}}),/data-action="push-on"/);
});
test('Today completion uses live task state and keeps stored plan intact',()=>{
 const x=state(),t=x.state.views['tasks:today'].env.data.tasks.find(t=>t.status!=='Completed');
 const r=x.b.command({command:'task.complete',args:{taskId:t.ref.id,actualMinutes:30},expected:t.expected},'complete');
 assert.equal(r.body.verified,true);
 x.state.views['tasks:today'].env=x.b.read('views/tasks',{scheduledFor:today}).body;
 assert.match(V.todayView(x.state,x.ctx),/data-action="task-reopen"/);
});
