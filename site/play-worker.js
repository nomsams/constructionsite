const root=new URL(self.registration.scope);
const local=(name)=>new URL(name,root);
const playRoot=local('play/');
const encoder=new TextEncoder();
let manifest,manifestUntil=0;

self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));

function session(mode,action){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('simulator-unlock',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('sessions');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('sessions',mode);
      const result=action(tx.objectStore('sessions'),root.pathname);
      tx.oncomplete=()=>{db.close();resolve(result.result);};
      tx.onerror=()=>{db.close();reject(tx.error);};
    };
  });
}

function getManifest(){
  if(manifest&&Date.now()<manifestUntil)return manifest;
  manifestUntil=Date.now()+15000;
  return manifest=fetch(local('bundle.json'),{cache:'no-cache'}).then(response=>{
    if(!response.ok)throw new Error('The simulator bundle is unavailable.');
    return response.json();
  }).catch(error=>{manifest=null;throw error;});
}

async function decrypt(entry,name,key,version){
  const url=local(`sealed/${entry.id}.bin`);
  url.searchParams.set('v',version);
  const response=await fetch(url);
  if(!response.ok)throw new Error('A simulator file could not be loaded.');
  const payload=new Uint8Array(await response.arrayBuffer());
  return crypto.subtle.decrypt({name:'AES-GCM',iv:payload.subarray(0,12),additionalData:encoder.encode(name)},key,payload.subarray(12));
}

self.addEventListener('message',event=>{
  if(event.data?.type!=='unlock'||!event.ports[0])return;
  const port=event.ports[0];
  event.waitUntil((async()=>{
    try{
      const info=await getManifest();
      const salt=Uint8Array.from(atob(info.salt),char=>char.charCodeAt(0));
      const input=await crypto.subtle.importKey('raw',encoder.encode(event.data.password),'PBKDF2',false,['deriveKey']);
      const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:info.iterations,hash:'SHA-256'},input,{name:'AES-GCM',length:256},false,['decrypt']);
      await decrypt(info.files.check,'check',key,info.salt);
      await session('readwrite',(store,id)=>store.put({key,version:info.salt,expires:Date.now()+8*3600000},id));
      port.postMessage({ok:true});
    }catch(error){
      port.postMessage({ok:false,message:error.name==='OperationError'?'Incorrect password.':error.message});
    }
  })());
});

self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(url.origin!==playRoot.origin||!url.pathname.startsWith(playRoot.pathname))return;
  event.respondWith((async()=>{
    try{
      let name=decodeURIComponent(url.pathname.slice(playRoot.pathname.length))||'index.html';
      if(name==='voyager'||name==='st5')name+='.html';
      const [info,active]=await Promise.all([getManifest(),session('readonly',(store,id)=>store.get(id))]);
      if(!active?.key||active.version!==info.salt||active.expires<Date.now()){
        if(event.request.mode!=='navigate')return new Response('Locked',{status:401});
        const gate=local('index.html');
        if(name==='voyager.html'||name==='st5.html')gate.searchParams.set('next',name.slice(0,-5));
        return Response.redirect(gate,302);
      }
      if(name==='check'||!Object.hasOwn(info.files,name))return new Response('File not found',{status:404});
      const entry=info.files[name],content=await decrypt(entry,name,active.key,info.salt);
      const headers=new Headers({'Content-Type':entry.type,'Cache-Control':'no-store','Accept-Ranges':'bytes'});
      const range=event.request.headers.get('range')?.match(/^bytes=(\d*)-(\d*)$/);
      if(range&&(range[1]||range[2])){
        const start=range[1]?Number(range[1]):Math.max(0,content.byteLength-Number(range[2]));
        const end=range[1]&&range[2]?Math.min(Number(range[2]),content.byteLength-1):content.byteLength-1;
        if(start>end)return new Response(null,{status:416,headers:{'Content-Range':`bytes */${content.byteLength}`}});
        headers.set('Content-Range',`bytes ${start}-${end}/${content.byteLength}`);
        headers.set('Content-Length',String(end-start+1));
        return new Response(content.slice(start,end+1),{status:206,headers});
      }
      headers.set('Content-Length',String(content.byteLength));
      return new Response(content,{headers});
    }catch{
      return new Response('The simulator file could not be opened. Return to the entrance and unlock it again.',{status:503});
    }
  })());
});
