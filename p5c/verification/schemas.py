"""Build the 1.5 schema set from the preserved 1.x contracts."""
import json
from pathlib import Path
root=Path(__file__).resolve().parents[2]
dest=root/'p5c/schemas/v1'
dest.mkdir(parents=True,exist_ok=True)
def put(name,d):
    schema={'$schema':'https://json-schema.org/draft/2020-12/schema','$id':name+'.json',**d}
    (dest/(name+'.json')).write_text(json.dumps(schema,indent=2)+'\n',encoding='utf8')
def obj(**fields):return dict(type='object',required=list(fields),properties=fields)
def array(item):return dict(type='array',items=item)
def ref(name):return {'$ref':name+'.json'}
def const(v):return {'const':v}
st={'type':'string'}
flag={'type':'boolean'}
ts=dict(st,format='date-time')
optional={'type':['string','null']}
uid=dict(st,format='uuid',pattern='^[A-Fa-f0-9]{8}-(?:[A-Fa-f0-9]{4}-){3}[A-Fa-f0-9]{12}$')
n=dict(type='integer',minimum=0)
minutes=dict(type=['integer','null'],minimum=0)
key=lambda size: dict(st,pattern='^[A-Za-z0-9_-]{'+str(size)+'}$')
base={p.stem:json.loads(p.read_text(encoding='utf8')) for p in (root/'pwa_src/v05/schemas/v1').glob('*.json')}
for k,v in base.items():put(k,v)
env=base['envelope']
env['properties']['warnings']['items']['properties']['code']['enum'].append('no_briefing')
env['properties']['data']['type']=['object','null']
env['if']={'properties':{'data':{'type':'null'}}}
env['then']={'properties':{'resource':const('today'),'warnings':{'contains':obj(code=const('no_briefing'),message=st)}}}
put('envelope',env)
session=base['session']
session['properties']['push']={'oneOf':[obj(vapidPublicKey=key(87)),const(None)]}
session['required'].append('push')
session['if']={'properties':{'features':obj(push=const(True))}}
session['then']={'properties':{'push':{'type':'object'}}}
session['else']={'properties':{'push':const(None)}}
put('session',session)
cmd=base['command-request']
cmd['if']={'properties':{'command':const('notifications.markRead')}}
cmd['then']={'properties':{'args':dict(obj(notificationId=uid),additionalProperties=False)}}
put('command-request',cmd)
brief=obj(schemaVersion=const('1.0'),date=dict(st,format='date'),generatedAt=ts,title=st,
          capacity=obj(availableMinutes=minutes,deepMinutes=minutes,known=flag,basis=optional,label=st),
          load=obj(plannedMinutes=minutes,overMinutes=minutes,markedTasks=minutes,label=st),
          top=array(obj(task={'type':'object'},rank=n,reason=st)),deferred=array(obj(task={'type':'object'},reason=st,reasonLabel=st,reasonCode=st)),
          goals=array({'type':'object'}),commitmentsDue=array({'type':'object'}),decisionsWaiting={'type':'object'},
          source={'enum':['code','model']},omitted=obj(sensitivityUnknown=n),warnings=array({}))
put('briefing',brief)
put('today',{'allOf':[ref('envelope'),obj(resource=const('today'),data={'oneOf':[ref('briefing'),const(None)]})]})
channel=obj(adapter={'enum':['email','push']},status={'enum':['delivered','failed','skipped']},at=ts)
item=obj(id=uid,createdAt=ts,localDate=st,kind=st,text=st,subject=optional,status=st,statusLabel=st,heldUntil=optional,read=flag,readAt=optional,route=st,privateOmitted=minutes,channels=array(channel))
put('notifications',{'allOf':[ref('envelope'),obj(resource=const('notifications'),data=obj(notifications=dict(array(dict(item,additionalProperties=False)),maxItems=50),unreadCount=n,quietUntil=optional))]})
sub=obj(endpoint=dict(st,format='uri',maxLength=1000,pattern='^https://'),keys=obj(p256dh=key(87),auth=key(22)))
sub['properties'].update(replaces=optional,refreshOnly=flag,expirationTime={'type':['number','null']})
put('subscription',sub)
put('subscription-result',obj(status={'enum':['created','refreshed','revoked']},id=uid,requestId=st))
put('deliver',obj(outboxId=uid,text=dict(st,pattern='^(Your briefing is ready|[0-9]{1,2} decisions? waiting|Your evening review is ready|Your weekly review is ready|Life OS test message)$'),route={'enum':['today','decisions','notifications','inbox','reviews']}))
out=obj(devices=n,sent=n,revoked=n,failed=n,statuses=array({'type':['integer','string']}))
out['properties']['trackingFailed']=flag
put('delivery-result',out)
put('internal-error',obj(error=obj(code=st,message=st)))
# ---- Contract 1.6 (Phase 6A): /views/reviews, review.answer, task.logMinutes
answer_values=['out_of_time','more_important','bigger','avoiding']
rref=obj(id=uid,title=st,url=optional,private=flag)
rtask=obj(ref=rref,status=st,completed=flag,cancelled=flag,plannedReason={'enum':['briefing_top','scheduled','due']},plannedLabel=st,inReview=flag,
          estMinutes=minutes,actualMinutes=minutes,deferCount=n,answer={'enum':answer_values+[None]},answerLabel=optional,canAnswer=flag,needsMinutes=flag,
          expected=obj(status=st,actualMinutes=minutes))
rdata=obj(date=dict(st,format='date'),today=dict(st,format='date'),state={'enum':['not_ready','open','closed']},opensAt=st,closesAt=st,
          dayOverCapacity={'type':['boolean','null']},tasks=array(dict(rtask,additionalProperties=False)),
          counts=obj(planned=n,completed=n,open=n,answered=n,toAnswer=n,missingMinutes=n),answers=array(obj(value={'enum':answer_values},label=st)),
          weekly={'oneOf':[{'type':'null'},obj(weekStart=dict(st,format='date'),weekEnd=dict(st,format='date'),generatedAt=ts,source={'enum':['model','code']},lead=st,
            sections=array(obj(n=n,key=st,question=st,answer=st,items=array({'type':'object'}))),recommendations=array(obj(text=st,refs=array({'type':'object'}))),numbers={'type':'object'})]})
put('reviews',{'allOf':[ref('envelope'),obj(resource=const('reviews'),data=rdata)]})
cmd=json.loads((dest/'command-request.json').read_text(encoding='utf8'))
cmd.pop('if',None);cmd.pop('then',None)
cmd['allOf']=[
  {'if':{'properties':{'command':const('notifications.markRead')}},'then':{'properties':{'args':dict(obj(notificationId=uid),additionalProperties=False)}}},
  {'if':{'properties':{'command':const('review.answer')}},'then':{'properties':{'args':dict(obj(date=dict(st,format='date'),taskId=uid,answer={'enum':answer_values}),additionalProperties=False)}}},
  {'if':{'properties':{'command':const('task.logMinutes')}},'then':{'properties':{'args':dict(obj(taskId=uid,actualMinutes=dict(type='integer',minimum=0,maximum=1440)),additionalProperties=False)}}}]
put('command-request',{k:v for k,v in cmd.items() if not k.startswith('$')})
