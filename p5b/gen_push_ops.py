"""Build review-only changes from the 15 Dec captured topology. No network I/O."""
import json, re, sys
from pathlib import Path
root=Path(__file__).resolve().parents[1]
review=root/'p5c/review'
def read(path):
    return (root/path).read_text(encoding='utf8')
sql=json.loads(read('p5c/review/sql.json'))
versions=json.loads(read('p5c/review/versions.json'))
q=sql['Load message']
assert q.count('SELECT o.id, o.status,') == 1
# Count unfinalised reservations even before a delivery record exists. Never expire a claim automatically.
q2=q.replace('SELECT o.id, o.status,', 'SELECT o.id, o.status, o.kind, o.push_text,').replace("AND EXISTS (SELECT 1 FROM deliveries", "AND ((s.status = 'sending' AND greatest(s.created_at, coalesce(s.release_after, s.created_at)) > now() - interval '1 day') OR EXISTS (SELECT 1 FROM deliveries").replace('$2::date))', '$2::date)))')
def change(node,path,value):
    return dict(type='setNodeParameter',nodeName=node,path='/'+path,value=value)
def wire(a,b,index=0,remove=False):
    return dict(type='removeConnection' if remove else 'addConnection', source=a,target=b,sourceIndex=index)
def add(name,t,v,pos,params,**kwargs):
    return dict(type='addNode',node=dict(name=name,type='n8n-nodes-base.'+t,typeVersion=v,position=pos,parameters=params,**kwargs))
def branch(name,pos,expr):
    cond=dict(leftValue='={{ '+expr+' }}',operator=dict(type='boolean',operation='true',singleValue=True),rightValue='')
    return add(name,'if',2.2,pos,dict(conditions=dict(combinator='and',conditions=[cond],options=dict(caseSensitive=True,leftValue='',typeValidation='loose')),options={}))
def pg(name,pos,query,values):
    return add(name,'postgres',2.6,pos,dict(operation='executeQuery',query=query,options=dict(queryReplacement='={{ ['+values+'] }}')))
def settings(name,**kwargs):
    return dict(type='setNodeSettings',nodeName=name,settings=kwargs)
def code(name,path):
    return change(name,'jsCode',read(path))
body = "={{ JSON.stringify({ outboxId: $('Decide').first().json.outbox_id, text: $('Load message').first().json.push_text, route: ({ briefing: 'today', blocking: 'decisions', review: 'reviews' })[$('Load message').first().json.kind] || 'today' }) }}"
ops = [
  {"type": "setNodeParameter", "nodeName": "Load message", "path": "/query", "value": q2},
  {"type": "addNode", "node": {"name": "Push?", "type": "n8n-nodes-base.if", "typeVersion": 2.2, "position": [1792, 160], "parameters": {"conditions": {"combinator": "and", "conditions": [{"leftValue": "={{ !!$('Load message').first().json.push_text }}", "operator": {"operation": "true", "singleValue": True, "type": "boolean"}, "rightValue": ""}], "options": {"caseSensitive": True, "leftValue": "", "typeValidation": "loose"}}, "options": {}}}},
  {"type": "addNode", "node": {"name": "Send push", "type": "n8n-nodes-base.httpRequest", "typeVersion": 4.2, "position": [2016, 64],

   "parameters": {"method": "POST", "url": "http://lifeos-gateway:8788/internal/deliver", "authentication": "genericCredentialType", "genericAuthType": "httpHeaderAuth",
      "sendBody": True, "specifyBody": "json", "jsonBody": body,
      "options": {"timeout": 30000, "redirect": {"redirect": {"followRedirects": False}}, "response": {"response": {"fullResponse": True, "neverError": True}}}}}},
  {"type": "setNodeSettings", "nodeName": "Send push", "settings": {"onError": "continueRegularOutput", "alwaysOutputData": True}},
  {"type": "setNodeParameter", "nodeName": "Finish", "path": "/jsCode", "value": read('p5b/src/03_finish.js')},
  {"type": "removeConnection", "source": "Email?", "target": "Finish", "sourceIndex": 1},
  {"type": "removeConnection", "source": "Send email", "target": "Finish"},
  {"type": "addConnection", "source": "Email?", "target": "Push?", "sourceIndex": 1},
  {"type": "addConnection", "source": "Send email", "target": "Push?"},
  {"type": "addConnection", "source": "Push?", "target": "Send push", "sourceIndex": 0},
  {"type": "addConnection", "source": "Push?", "target": "Finish", "sourceIndex": 1},
  {"type": "addConnection", "source": "Send push", "target": "Finish"},
]

lib=read('p5b/src/lib.js')
decide=lib+'\n'+read('p5b/src/02_decide.js')
# This is a second, independent statement following the committed status change.
# Every concurrent winner sees earlier claims, or the corresponding completed deliveries.
again=decide[:decide.index('const now = new Date(P.now)')]+"""
const now = new Date();
if (!r.id || r.status !== 'sending') throw Error('Reservation unavailable: another run may have claimed this message');
""" + decide[decide.index('const hold = '):]
eligible=" AND (status = 'queued' OR (status IN ('held_quiet','held_budget') AND release_after <= now())) "
def guard(query,where):
    assert query.count(' RETURNING ')==1
    return query.replace(' RETURNING ',where+'RETURNING ')
record="""WITH marked AS (
 UPDATE outbox SET status = $2 WHERE id = $1::uuid AND status = 'sending'
 AND is_test = $4::boolean RETURNING id, status, is_test
), added AS (
 INSERT INTO deliveries(outbox_id,adapter,status,detail,is_test)
 SELECT marked.id, x->>'adapter', x->>'status', x->>'detail', marked.is_test
 FROM marked CROSS JOIN jsonb_array_elements($3::jsonb) x RETURNING 1
)
SELECT id,status,(SELECT count(*) FROM added)::int AS deliveries FROM marked;"""
ops += [
 change('Record delivery','query',record),
 change('Decide','jsCode',decide),
 change('Mark sending','query',guard(sql['Mark sending'],eligible)),
 settings('Mark sending',alwaysOutputData=True),
 change('Hold','query',guard(sql['Hold'],eligible)),
 code('Out','p5b/src/out.js'),
 pg('Read reservation',[1232,-400],q2.replace('$2::date',"(now() AT TIME ZONE 'Europe/London')::date"),"$json.id"),
 settings('Read reservation',alwaysOutputData=True),
 add('Recheck','code',2,[1456,-400],dict(jsCode=again)),
 branch('Allowed?',[1680,-400],"$json.action === 'send'"),
 pg('Return to hold',[1904,-288],guard(sql['Hold']," AND status = 'sending' "),"$json.outbox_id, $json.status, $json.release_after, $json.reason"),
 wire('Mark sending','Email?',remove=True),wire('Mark sending','Read reservation'),
 wire('Read reservation','Recheck'),wire('Recheck','Allowed?'),wire('Allowed?','Email?'),
 wire('Allowed?','Return to hold',1),wire('Return to hold','Out')]
cmd=[
 code('Route','p2/api-command/src/route.js'),code('Finish','p2/api-command/src/finish.js'),
 branch('Mark read?', [880,-560],"$json.route === 'markRead'"),
 pg('Mark read',[1104,-560],read('p2/api-command/src/mark_read.sql'),'$json.notificationId, $json.user_id'),
 settings('Mark read',alwaysOutputData=True,onError='continueRegularOutput'),
 wire('Route ok?','Scope?',remove=True),wire('Route ok?','Mark read?'),
 wire('Mark read?','Scope?',1),wire('Mark read?','Mark read'),wire('Mark read','Finish')]
api=[code('Route','p1/api-read/src/route.js'),code('Shape today','p1/api-read/src/shape_today.js'),code('Shape notifications','p1/api-read/src/shape_notifications.js')]
lines=read('p5/src/03_build_candidates.js').splitlines()
after=[l for l in lines if '7. Be direct' in l or 'c.markedToday ?' in l]
before=json.loads(read('p5c/review/prompt-before.json'))
assert len(after)==len(before)==2
plan={'05_daily_briefing':[dict(node='Build candidates',replaceExactlyOnce=list(zip(before,after))),code('Briefing message','p5/src/11_briefing_message.js')],
      'api-command':cmd,'api-read':api,'sub_send_message':ops}
bindings={}
for name,steps in plan.items():
    nodes=set(versions[name]['nodes'])
    edges={(a,b['node'],idx) for a,out in versions[name]['edges'].items() for idx,items in enumerate(out['main']) for b in items}
    for step in steps:
        if step.get('type')=='addNode':
            node=step['node']
            assert node['name'] not in nodes
            nodes.add(node['name'])
            if node['type'].endswith('postgres'): bindings[node['name']]='postgres'
            if node['name']=='Send push': bindings[node['name']]='httpHeaderAuth'
        elif 'source' in step:
            edge=step['source'],step['target'],step.get('sourceIndex',0)
            assert edge[0] in nodes and edge[1] in nodes
            if step['type']=='removeConnection': edges.remove(edge)
            else:
                assert edge not in edges
                edges.add(edge)
        elif 'nodeName' in step: assert step['nodeName'] in nodes
    if name=='sub_send_message':
        assert [b for a,b,i in edges if a=='Mark sending']==['Read reservation']
        assert not any(b=='Finish' and a in ('Send email','Email?') for a,b,i in edges)
bundle=dict(reviewOnly=True,requiredBindings=bindings,base={k:v['draft'] for k,v in versions.items()},changes=plan)
if len(sys.argv)>1:
    # Only bind against a fresh metadata-only inventory. Never accept credentials or values.
    metadata=json.loads(Path(sys.argv[1]).read_text(encoding='utf8'))
    if metadata['versions']!=bundle['base']: sys.exit('Workflow drift: reconcile before binding')
    for steps in plan.values():
        for step in steps:
            n=step.get('node')
            if not isinstance(n,dict) or n['name'] not in bindings: continue
            t=bindings[n['name']]
            expected='Life OS n8n → gateway' if t=='httpHeaderAuth' else 'Life OS Postgres (lifeos_n8n)'
            c=metadata[t]
            if c['name']!=expected or not re.fullmatch('[A-Za-z0-9_-]{8,64}',c['id']) or re.search('placeholder|replace|dummy',c['id'],re.I):
                sys.exit('Missing verified binding for '+t)
            n['credentials']={t:dict(id=c['id'],name=expected)}
(review/('bound.local.json' if len(sys.argv)>1 else 'draft-review.json')).write_text(json.dumps(bundle,indent=2),encoding='utf8')
