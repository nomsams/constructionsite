const form=document.querySelector('#unlock');
const message=document.querySelector('#message');
const button=form.querySelector('button');
const password=document.querySelector('#password');
const next=new URLSearchParams(location.search).get('next');
const scene=next==='voyager'?'voyager.html':next==='st5'?'st5.html':'index.html';
const destination=new URL('play/'+scene,location.href);
const registrationReady=async()=>{
  if(!navigator.serviceWorker||!window.crypto?.subtle)throw new Error('Open the simulator over HTTPS in a full browser.');
  await navigator.serviceWorker.register('./play-worker.js');
  return navigator.serviceWorker.ready;
};

form.addEventListener('submit',async event=>{
  event.preventDefault();
  button.disabled=true;message.textContent='Unlocking…';
  try{
    const registration=await registrationReady();
    const channel=new MessageChannel();
    const reply=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Unlock timed out. Try again.')),20000);
      channel.port1.onmessage=event=>{clearTimeout(timer);resolve(event.data);};
    });
    registration.active.postMessage({type:'unlock',password:password.value},[channel.port2]);
    const result=await reply;
    if(result.ok)location.replace(destination);
    else throw new Error(result.message);
  }catch(error){
    message.textContent=error.message||'The simulator could not be unlocked.';
    password.select();
  }finally{button.disabled=false;}
});
