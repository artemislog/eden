// Test preload: fail closed before importing application modules.
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
childProcess.spawn = () => {
  const p=new EventEmitter();p.stdout=new PassThrough();p.stderr=new PassThrough();p.stdin=new PassThrough();p.kill=()=>{};
  queueMicrotask(()=>{p.stderr.end('OFFLINE TEST: CLI disabled');p.stdout.end();p.emit('close',1);});return p;
};
for(const key of ['spawnSync','exec','execFile','execSync','execFileSync','fork']) childProcess[key]=()=>{throw Error('OFFLINE TEST: subprocess disabled');};
syncBuiltinESMExports();
const localFetch=globalThis.fetch;
globalThis.fetch=(input,options)=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.protocol!=='http:' || url.hostname!=='127.0.0.1' || url.port==='4328' || url.port==='4329' || url.port==='11434')return Promise.reject(Error('OFFLINE TEST: external/live network disabled'));
  return localFetch(input,options);
};
