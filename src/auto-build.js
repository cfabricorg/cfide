// One debounced, serial build lane. Editing never queues intermediate versions;
// an in-flight build can finish (and reuse its compiler), but cannot publish.
export function autoBuild({canStart,build,complete,failed,changed=()=>{},delay=2000}) {
  let version=0,pending=null,running=null,timer;
  function wake(){
    clearTimeout(timer);
    timer=null;
    if(pending&&!running&&canStart())
      timer=setTimeout(start,Math.max(0,pending.at+(typeof delay==='function'?delay():delay)-performance.now()));
    changed();
  }
  function start(){
    timer=null;
    if(!pending||running||!canStart())return wake();
    const task=pending;
    pending=null;
    running=Promise.resolve().then(()=>build(task.at)).then(value=>{
      if(task.version===version&&canStart())complete(value);
      return value; // A manual Run can claim this build after cancelling publication.
    },error=>{
      if(task.version===version&&canStart())failed(error);
    }).finally(()=>{running=null;wake();});
    changed();
  }
  return {
    request(){pending={version:++version,at:performance.now()};wake();},
    cancel(){version++;pending=null;wake();},
    wake,
    drain(){return running||Promise.resolve();},
    get pending(){return !!pending;},
    get running(){return !!running;}
  };
}
