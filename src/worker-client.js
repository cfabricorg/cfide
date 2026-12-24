export function workerCall(worker, message, signal, timeout=30000) {
  return new Promise((resolve,reject)=>{
    let timer;
    const finish=(error,value)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);worker.terminate();error?reject(error):resolve(value);};
    const abort=()=>finish(Error('Stopped'));
    if(signal?.aborted) return abort();
    signal?.addEventListener('abort',abort,{once:true});
    worker.onmessage=({data})=>finish(data.error?Error(data.error):null,data);
    worker.onerror=e=>finish(Error(e.message||'Worker failed'));
    timer=setTimeout(()=>finish(Error('Operation timed out')),timeout);
    worker.postMessage(message);
  });
}
