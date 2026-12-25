export function workerCall(worker, message, signal, timeout=30000,onLog=()=>{},onInput,keepAlive=false) {
  return new Promise((resolve,reject)=>{
    let timer;
    const finish=(error,value)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);worker.onmessage=worker.onerror=null;if(error||!keepAlive)worker.terminate();error?reject(error):resolve(value);};
    const abort=()=>finish(Error('Stopped'));
    if(signal?.aborted) return abort();
    signal?.addEventListener('abort',abort,{once:true});
    const arm=()=>{timer=setTimeout(()=>finish(Error('Operation timed out')),timeout);};
    worker.onmessage=({data})=>{
      if(data.log!==undefined){onLog(data.log,data.channel);return;}
      if(data.stdin&&onInput){
        clearTimeout(timer);
        onInput(input=>{arm();worker.postMessage({input});});
        return;
      }
      finish(data.error?Error(data.error):null,data);
    };
    worker.onerror=e=>finish(Error(e.message||'Worker failed'));
    arm();
    worker.postMessage(message);
  });
}
