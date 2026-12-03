import {loadConfig,saveConfig,configPath} from './config.mjs';
import {RunnerClient,publicAgents} from './client.mjs';
import {analyze} from './agent.mjs';
import {startSandbox,stopSandbox} from './docker.mjs';
import {loadAgentProfiles,normalizeProfile,validateCommandProfile} from './command-adapter.mjs';
import {dockerImageId,dockerVersion} from './offline/docker-process.mjs';
import {readFile} from 'node:fs/promises';

// Parse the small command line surface without adding a dependency to the Runner package.
function argumentsMap(values){
 const result={};
 for(let index=0;index<values.length;index++){
  const value=values[index];
  if(!value.startsWith('--'))continue;
  const key=value.slice(2);
  if(key==='arg'){
   if(values[index+1]===undefined)throw new Error('--arg 缺少参数值');
   (result.arg||=[]).push(values[++index]);
   continue;
  }
  result[key]=values[index+1]===undefined||values[index+1].startsWith('--')?true:values[++index];
 }
 return result;
}

const [command='run',...rest]=process.argv.slice(2);const args=argumentsMap(rest);
if(command==='pair')await pair(args);else if(command==='run')await run(args);else if(command==='offline'){const {runOffline}=await import('./offline/cli.mjs');try{await runOffline(args);}catch(error){console.error(`离线测评失败：${error.message||error}`);process.exitCode=1;}}else if(command==='status')await status();else if(command==='doctor')await doctor();else if(command==='version')await version();else if(command==='help'||command==='--help'||command==='-h')usage();else{usage();process.exitCode=2;}

// Exchange the browser-generated one-time code for a long-lived local token.
async function pair(args){
 const serverUrl=String(args.url||'').replace(/\/$/,'');const pairingCode=String(args.token||'');
 if(!serverUrl||!pairingCode)throw new Error('pair 需要 --url <网站地址> 和 --token <配对码>');
 const profiles=await pairingProfiles(args);
 let sandbox={enabled:false,image:''};
 if(args['docker-image']){
  const image=String(args['docker-image']).trim();
  if(!image)throw new Error('--docker-image 需要有效镜像名');
  sandbox={
   enabled:true,
   image,
   imageId:await dockerImageId(image),
   dockerVersion:await dockerVersion()
  };
  console.log(`Docker Agent 检查通过：${image} · Engine ${sandbox.dockerVersion}`);
 }
 const config={serverUrl,runnerVersion:await packageVersion(),agent:profiles[0],agents:profiles,sandbox};
 const response=await rawRequest(serverUrl+'/api/runner/register',{method:'POST',body:JSON.stringify({pairingCode,displayName:String(args.name||'我的本地 Runner'),runnerVersion:config.runnerVersion,agents:publicAgents(config)})});
 config.runnerId=response.id;config.runnerToken=response.runnerToken;delete response.runnerToken;await saveConfig(config);
 console.log(`Runner 配对成功：${config.runnerId}`);console.log(`已配置 Agent：${profiles.map(profile=>`${profile.name} (${profile.model})`).join(', ')}`);console.log(`配置文件：${configPath}`);console.log('长 Token 和 Agent 命令配置只保存在本机配置文件中。');
}

// Build local profiles from a JSON manifest or the concise command-line form.
async function pairingProfiles(args){
 if(args['agent-config']){
  const profiles=await loadAgentProfiles(String(args['agent-config']));
  return Promise.all(profiles.map(async profile=>{
   const adapter=String(profile.adapter||'command').toLowerCase();
   if(adapter==='command')return {...await validateCommandProfile({...profile,adapter:'command'}),adapter:'command'};
   if(adapter!=='http')throw new Error(`不支持的 Agent adapter：${adapter}`);
   if(!profile.endpoint)throw new Error(`HTTP Agent ${profile.name||''} 缺少 endpoint`);
   return {...profile,adapter:'http',mode:profile.mode||'local',model:String(profile.model||'unknown')};
  }));
 }
 const adapter=String(args.adapter||'http').toLowerCase();
 if(adapter==='command'){
  if(!args.command)throw new Error('command Adapter 需要 --command <可执行文件>');
  const profile=await validateCommandProfile(normalizeProfile({
   name:String(args['agent-name']||'我的本地 Agent'),
   model:String(args.model||'command-agent'),
   version:String(args.version||'unknown'),
   adapter:'command',
   command:String(args.command),
   args:Array.isArray(args.arg)?args.arg:[],
   stdin:String(args.stdin||'prompt'),
   output:String(args.output||'auto'),
   cwd:args.cwd?String(args.cwd):null,
   timeoutSeconds:Number(args['timeout-seconds']||300),
   promptTemplate:args['prompt-file']?await readFile(String(args['prompt-file']),'utf8'):undefined
  }));
  return [{...profile,adapter:'command'}];
 }
 if(adapter!=='http')throw new Error('--adapter 只能是 http 或 command');
 return [{
  name:String(args['agent-name']||'我的本地 Agent'),
  endpoint:String(args['agent-url']||'http://127.0.0.1:8000'),
  model:String(args.model||'mock-model'),
  token:String(args['agent-token']||''),
  version:String(args.version||'unknown'),
  mode:'local',
  adapter:'http'
 }];
}

// Poll the website, execute each task locally, and upload only the redacted Agent result.
async function run(args){
 const config=await loadConfig();const client=new RunnerClient(config);let running=true;
 process.on('SIGINT',()=>{running=false;});process.on('SIGTERM',()=>{running=false;});
 console.log(`Runner 已启动：${config.runnerId}`);await client.heartbeat(config);
 let lastHeartbeat=Date.now();
 while(running){
  if(Date.now()-lastHeartbeat>15000){await client.heartbeat(config);lastHeartbeat=Date.now();}
  const envelope=await client.next();const job=envelope?.jobId?envelope:null;
  if(!job){await sleep(1000);continue;}
  await executeJob(client,config,job);
  if(args.once)return;
 }
 console.log('Runner 已停止。');
}

// Choose a local Agent profile by name/model and optionally run it inside Docker.
async function executeJob(client,config,job){
 const request=job.request||{};const profile=selectProfile(config,request);const started=Date.now();let sandbox=null;
 const taskLabel=request.taskId||job.jobId;
 const budget=Number(request.budget?.timeoutSeconds);
 console.log(`任务开始：${taskLabel} · ${profile.name||profile.model||'Local Agent'}${Number.isFinite(budget)&&budget>0?` · 预算 ${budget} 秒`:''}`);
 const progressTimer=setInterval(()=>{
  console.log(`任务进行中：${taskLabel} · 已运行 ${Math.round((Date.now()-started)/1000)} 秒`);
 },15000);
 try{
  let endpoint=profile.endpoint;
  const commandAdapter=profile.adapter==='command'||profile.mode==='command';
  if(!commandAdapter&&(profile.mode==='docker'||config.sandbox?.enabled)){sandbox=await startSandbox(profile.image||config.sandbox.image);endpoint=sandbox.endpoint;}
  const response=await analyze({...profile,endpoint},request,{
   onProgress:message=>console.log(`任务进度：${taskLabel} · ${message}`)
  });
  await client.result(job.jobId,{status:'completed',response,elapsedMs:Date.now()-started});
  console.log(`任务完成：${taskLabel} · ${Math.round((Date.now()-started)/1000)} 秒`);
 }catch(error){
  const status=error.code==='agent_timeout'?'timeout':'failed';
  try{await client.result(job.jobId,{status,errorCode:error.code||'runner_error',errorMessage:String(error.message||error).slice(0,500),elapsedMs:Date.now()-started});}catch(uploadError){console.error('任务结果上传失败：',uploadError.message);}
  console.error(`任务失败：${taskLabel} · ${error.code||status} · ${error.message||error}`);
 }finally{clearInterval(progressTimer);await stopSandbox(sandbox);}
}

// Keep profile selection deterministic so a run cannot silently switch Agent implementations.
function selectProfile(config,request){
 const profiles=Array.isArray(config.agents)&&config.agents.length?config.agents:[config.agent];
 const requested=String(request.model||'');const named=String(request.agentName||'');
 return profiles.find(item=>item&&(item.model===requested||item.name===named))||profiles[0]||{};
}

async function status(){const config=await loadConfig();console.log(JSON.stringify({configPath,runnerId:config.runnerId,serverUrl:config.serverUrl,agents:publicAgents(config)},null,2));}

async function version(){
 console.log(`CryptoBench Runner ${await packageVersion()}`);console.log(`Node ${process.version}`);console.log(`Platform ${process.platform}-${process.arch}`);
}

async function packageVersion(){
 const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
 return String(pkg.version||'unknown');
}

function usage(){
 console.log('用法：cryptobench-runner.cmd <pair|run|offline|status|doctor|version> [options]');
 console.log('  pair    使用网站生成的一次性配对码注册本机 Runner');
 console.log('  run     轮询并执行网站下发的测评任务');
 console.log('  offline 使用本地题库和 Docker 在完全离线环境执行测评');
 console.log('  status  查看本机 Runner 配置与公开能力');
 console.log('  doctor  检查已保存的本地 Agent 配置');
 console.log('  version 查看 Runner、Node 和平台版本');
}

// Validate every local command profile without contacting the website or running a benchmark task.
async function doctor(){
 const config=await loadConfig();
 if(config.sandbox?.enabled){
  console.log(`OK  Docker ${await dockerVersion()} · ${config.sandbox.image} · ${await dockerImageId(config.sandbox.image)}`);
 }
 const profiles=Array.isArray(config.agents)&&config.agents.length?config.agents:[config.agent||{}];
 for(const profile of profiles){
  if(profile.adapter==='command'||profile.mode==='command'){
   const checked=await validateCommandProfile({...profile,adapter:'command'});
   console.log(`OK  ${checked.name||'Local Agent'} · ${checked.model} · ${checked.command} · ${checked.cwd||'每个任务使用独立临时目录'}`);
  }else{
   console.log(`OK  ${profile.name||'Local Agent'} · ${profile.model||'unknown'} · ${profile.endpoint||'(docker 或旧版配置)'}`);
  }
 }
}

async function rawRequest(url,options){
 const response=await fetch(url,{...options,headers:{'Content-Type':'application/json','Accept':'application/json'}});const text=await response.text();let body;try{body=text?JSON.parse(text):null;}catch{body={error:text};}if(!response.ok)throw new Error(body?.error||`网站返回 HTTP ${response.status}`);return body;
}
function sleep(milliseconds){return new Promise(resolve=>setTimeout(resolve,milliseconds));}
