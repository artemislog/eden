import {mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join,dirname} from 'node:path';
const root=join(dirname(fileURLToPath(import.meta.url)),'data','cli-profiles');
export function cliEnabled(kind){return ['claude','codex','nlm','dev'].includes(kind)&&process.env[`EDEN_PUBLIC_ENABLE_${kind.toUpperCase()}`]==='1';}
export function isolatedCliEnvironment(kind){
  if(!['claude','codex','nlm'].includes(kind))throw Error('Unknown isolated CLI');
  const home=join(root,kind);mkdirSync(home,{recursive:true});
  const env={};
  for(const key of ['PATH','Path','SystemRoot','WINDIR','COMSPEC','PATHEXT','TEMP','TMP'])if(process.env[key])env[key]=process.env[key];
  Object.assign(env,{HOME:home,USERPROFILE:home,APPDATA:join(home,'AppData','Roaming'),LOCALAPPDATA:join(home,'AppData','Local'),XDG_CONFIG_HOME:join(home,'.config'),XDG_DATA_HOME:join(home,'.local','share'),CLAUDE_CONFIG_DIR:join(home,'.claude'),CODEX_HOME:join(home,'.codex'),PYTHONIOENCODING:'utf-8'});
  for(const dir of [env.APPDATA,env.LOCALAPPDATA,env.CLAUDE_CONFIG_DIR,env.CODEX_HOME,env.XDG_CONFIG_HOME,env.XDG_DATA_HOME])mkdirSync(dir,{recursive:true});
  return env;
}
