// Local headless Chrome, synthetic backend only. No debugging listener.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createFakeBackend} from '../lifeos-pwa/src/fakebackend.js';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../lifeos-pwa');
const chrome=process.env.CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const manual=process.argv.includes('--serve');
for(const mode of manual?['desktop']:['desktop','mobile','disabled']){
 const backend=createFakeBackend({today:new Date().toISOString().slice(0,10)});
 const calls=[], profile=manual?null:fs.mkdtempSync(path.join(here,'chrome-'));
 let done, timer, updated=false;
 const completion=new Promise(r=>{done=r;timer=setTimeout(()=>r('timeout'),manual?480000:30000)});
 const server=http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://localhost'),p=u.pathname;
  let input='';if(req.method==='POST')for await(const chunk of req)input+=chunk;
  if(p==='/result'){res.end('ok');done(input);return}
  if(p==='/update'){updated=true;res.end();return}
  if(p.startsWith('/api/v1/')){
   let resource=p.slice(8),out;
   calls.push(resource);
   if(resource==='session'){
    const s=backend.session(); s.features.push=!manual&&mode!=='disabled';s.features.views.notifications=mode!=='disabled';
    s.push={vapidPublicKey:'BA'+ 'A'.repeat(85)};out=s;
   }else if(resource==='commands'){
    let a=JSON.parse(input); calls.push(a.command);
    out=backend.command(a,req.headers['idempotency-key']).body;
   }else if(resource.startsWith('push/'))out={id:'test',status:req.method==='DELETE'?'revoked':'created'};
   else{
    out=backend.read(resource,Object.fromEntries(u.searchParams)).body;
    if(resource==='views/today'&&mode==='mobile'){out.data=null;out.resource='today';out.warnings=[{code:'no_briefing',message:'No briefing yet today.'}]}
    if(resource==='views/notifications')out.data.quietUntil='2030-01-01T10:00:00Z';
   }
   res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(out));return;
  }
  if(p==='/test.js'){res.setHeader('Content-Type','text/javascript');res.end('('+client.toString()+')('+JSON.stringify(mode)+')');return}
  let f=path.resolve(root,'.'+(p==='/'?'/index.html':p));
  if(!f.startsWith(root+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){res.writeHead(404);res.end();return}
  let b=fs.readFileSync(f);
  if(!manual&&f.endsWith('.html'))b=b.toString().replace('</head>','<script src="/test.js"></script></head>');
  if(p==='/sw.js'&&updated)b=b.toString().replace('future-self-shell-', 'future-self-shell-next-');
  res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'})[path.extname(f)]||'text/plain');res.end(b);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 if(manual){console.log('http://127.0.0.1:'+server.address().port+'/');await completion;server.close();break}
 const firefox='C:/Program Files/Mozilla Firefox/firefox.exe';
 const useFirefox=!process.env.CHROME&&fs.existsSync(firefox);
 const child=spawn(useFirefox?firefox:chrome,useFirefox?['-headless','-no-remote','-profile',profile,'-width',mode==='desktop'?'1360':'390','-height','920','http://127.0.0.1:'+server.address().port+'/']:['--headless=new','--disable-gpu','--in-process-gpu','--disable-dev-shm-usage','--enable-logging=stderr','--disable-gpu-compositing','--disable-background-networking','--disable-sync','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-component-update','--user-data-dir='+profile,'--window-size='+(mode==='desktop'?'1340,960':'390,844'),'http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,stdio:['ignore','ignore','inherit'],env:{...process.env,TMP:profile,TEMP:profile}});
 child.on('error',e=>done(e.message));child.on('exit',c=>done('early exit '+c));
 const result=await completion;clearTimeout(timer);server.close();server.closeAllConnections();
 console.log(mode,result,calls.join(' '));
 if(child.pid && child.exitCode===null){child.kill();await new Promise(r=>setTimeout(r,800))}
 try{if(path.dirname(profile)===here&&path.basename(profile).startsWith('chrome-'))fs.rmSync(profile,{recursive:true,force:true,maxRetries:8,retryDelay:250});}catch{console.log('locked profile',profile)}
 if(!result.startsWith('PASS')){process.exitCode=1;break}
 if(mode==='desktop'&&!['task.complete','notifications.markRead','push/subscriptions/test'].every(c=>calls.includes(c)))process.exitCode=1;
}
async function client(mode){
 const pause=ms=>new Promise(r=>setTimeout(r,ms)), q=s=>document.querySelector(s),has=s=>document.body?.innerText.includes(s);
 const until=async(fn,label)=>{for(let i=0;i<120;i++){if(fn())return;await pause(50)}throw Error(label)};
 const action=a=>'[data-action="'+a+'"]';
 const click=async a=>{await until(()=>q(action(a)),a);q(action(a)).click();await pause(150)};
 const nav=async name=>{location.hash=name;await pause(400);if(document.documentElement.scrollWidth>innerWidth+1)throw Error('overflow '+name)};
 let sub=null;
 if(mode==='mobile') delete window.PushManager;
 if(mode==='desktop'){
  Object.defineProperty(window,'Notification',{value:{permission:'default',requestPermission:async()=>Notification.permission='granted'}});
  Object.defineProperty(ServiceWorkerRegistration.prototype,'pushManager',{get:()=>({getSubscription:async()=>sub,subscribe:async options=>sub={endpoint:'https://web.push.apple.com/synthetic',options,toJSON(){return {endpoint:this.endpoint}},async unsubscribe(){sub=null;return true}}})});
 }
 let result;
 try{
  await until(()=>q(action('task-complete')),'today task');
  await until(()=>navigator.serviceWorker.controller,'SW control');
  if(mode==='mobile')await until(()=>has('No briefing yet'),'absent');
  if(mode==='desktop'){
   await until(()=>has('Not today')&&has('available'),'capacity and deferrals');
   await click('task-complete');q('form[data-form="task-complete"]').requestSubmit();await pause(550);
  }
  for(const v of ['goals','tasks','decisions','inbox']){await nav(v);if(v==='goals'){await click('import');await nav('goals')}}
  await nav('notifications');
  if(mode==='disabled'){if(q('a[href="#notifications"]')||has('Your briefing is ready'))throw Error('gated')}
  else{
   await until(()=>has('Your briefing is ready')&&has('Quiet until'),'list');
   if(mode==='desktop'){
    await click('notification-read');await until(()=>!q(action('notification-read')),'read');
    await click('push-on');await click('push-off');await until(()=>q(action('push-on')),'off');
   }else await until(()=>has('Not supported here'),'unsupported');
  }
  const reg=await navigator.serviceWorker.ready;
  if(!(await caches.keys()).some(k=>k.includes('next-'))){await fetch('/update');await reg.update();await until(()=>reg.waiting,'waiting worker');
  history.replaceState(null,'','#today');const old=navigator.serviceWorker.controller;reg.waiting.postMessage({type:'SKIP_WAITING'});
  await until(()=>old!==navigator.serviceWorker.controller,'worker update');
  }
  for(const name of await caches.keys())for(const req of await(await caches.open(name)).keys())if(req.url.includes('/api/'))throw Error('API cached');
  if(localStorage.length||sessionStorage.length||(await indexedDB.databases()).length)throw Error('persistent state');
  result='PASS width '+innerWidth;
 }catch(e){result=e.message+' '+document.body?.innerText.slice(0,145)}
 await fetch('/result',{method:'POST',body:result});
}
