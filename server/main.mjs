import {createServer} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildProject,processRun} from './build.mjs';
import {analyzeProject} from './lsp.mjs';
const root=fileURLToPath(new URL('../dist/',import.meta.url));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.wasm':'application/wasm','.svg':'image/svg+xml','.json':'application/json'};
const MAX_REQUEST=24*1024*1024;
export async function start({port=0,cf=process.env.CFABRIC||'cfabric',allowNativeRun=false}={}){
  const version=await processRun(cf,['--version']);if(version.code)throw Error('CFabric --version failed');
  const token=randomBytes(32).toString('hex');let busy=false,lspBusy=false;
  const server=createServer(async(req,res)=>{
    const origin=`http://127.0.0.1:${server.address().port}`;
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','no-store');res.setHeader('Cross-Origin-Resource-Policy','same-origin');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; worker-src 'self'; connect-src 'self' https:; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
    const json=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(obj));};
    if(req.headers.host!==new URL(origin).host||(req.headers.origin&&req.headers.origin!==origin)||req.headers['sec-fetch-site']==='cross-site')return json(403,{error:'Local origin required'});
    const url=new URL(req.url,origin);
    if(req.method==='GET'&&url.pathname==='/api/session')return json(200,{token,version:version.output.trim(),allowNativeRun});
    if(req.method==='POST'&&['/api/build','/api/lsp'].includes(url.pathname)){
      const lsp=url.pathname==='/api/lsp';
      const supplied=String(req.headers['x-cf-token']||'');if(!/^[a-f0-9]{64}$/.test(supplied)||!timingSafeEqual(Buffer.from(supplied),Buffer.from(token))||req.headers['content-type']!=='application/json')return json(403,{error:'Invalid session'});
      if(lsp?lspBusy:busy)return json(409,{error:'Compiler busy'});
      if(lsp)lspBusy=true;else busy=true;
      const controller=new AbortController();res.once('close',()=>controller.abort());
      try{let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>MAX_REQUEST){json(413,{error:'Request too large'});return;}chunks.push(chunk);}const result=await (lsp?analyzeProject:buildProject)(JSON.parse(Buffer.concat(chunks).toString()),{cf,allowNativeRun,signal:controller.signal});json(200,result);}catch(e){if(!res.destroyed)json(400,{error:e.message,output:e.output,diagnostics:e.diagnostics});}finally{if(lsp)lspBusy=false;else busy=false;}return;
    }
    if(!['GET','HEAD'].includes(req.method))return json(405,{error:'Method not allowed'});
    try{const path=resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));if(!path.startsWith(root.endsWith(sep)?root:root+sep)||!(await stat(path)).isFile())throw Error('Not found');res.writeHead(200,{'Content-Type':types[extname(path)]||'application/octet-stream'});res.end(req.method==='HEAD'?undefined:await readFile(path));}catch{return json(404,{error:'Not found; run npm run build first'});}
  });
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',ok);});
  return server;
}
// When launched by the macOS app, exit if the parent goes away. Without this a
// SIGKILLed app leaves node holding a loopback port forever.
const parentPid=Number(process.env.CFIDE_PARENT_PID||0);
if(parentPid>0){setInterval(()=>{try{process.kill(parentPid,0);}catch{process.exit(0);}},1000).unref();}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){const server=await start({port:Number(process.env.PORT||0),cf:process.env.CFABRIC||'cfabric',allowNativeRun:process.argv.includes('--allow-native-run')});console.log(`CF IDE: http://127.0.0.1:${server.address().port}\nTrusted local projects only. Native execution ${process.argv.includes('--allow-native-run')?'enabled':'disabled'}.`);}
