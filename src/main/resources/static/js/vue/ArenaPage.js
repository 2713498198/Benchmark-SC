import {timeMetrics,secondsText,alignedCategories,categoryText,reportCsvRows} from '../report-metrics.js';
import {reactive,ref,computed,watch,onMounted,onUnmounted,nextTick} from '/vendor/vue/vue.esm-browser.prod.js';
import {useApp,SvgIcon} from './shared.js';
import {datasets,models,agents} from '../data.js';
import {downloadFile,csv} from '../core.js';
import {executionSourceLabel} from '../execution-sources.js';
import RunProgress from './RunProgress.js';
import ExecutionSourceSelector from './ExecutionSourceSelector.js';
import RunnerExecutionSelector from './RunnerExecutionSelector.js';
import ModuleGuideCard from './ModuleGuideCard.js';

const defaultForm=()=>({name:'我的密码分析 Agent',source:'local',runnerId:'',image:'cryptobench-mock-agent:local',endpoint:'http://127.0.0.1:8000',model:models[0],datasetId:'cryptobench-sc-v4',version:'4.2.0',budget:'standard',scope:'full',seed:42,token:'',gatewayProviderId:'',gatewayKey:''});
const budgetName=b=>b==='extended'?'扩展 · 600s / 40 次调用':'标准 · 300s / 20 次调用';
const usageLabel=u=>u?.inputTokens!=null&&u?.outputTokens!=null?`${u.inputTokens.toLocaleString()} 输入 / ${u.outputTokens.toLocaleString()} 输出 Token`:`未完整提供（${u?.knownTasks||0}/${u?.taskCount||0} 项）`;
const usageSourceLabel=value=>({provider_gateway:'服务端网关记录',device_gateway_reported:'设备网关上报',device_reported:'执行设备上报',agent_reported:'Agent 自报',mixed:'混合来源',unknown:'未记录'}[value]||'未记录');
const costStatusLabel=value=>({calculated:'已计算',missing_price:'缺少模型价格',missing_usage:'缺少 Token 用量',invalid_usage:'Token 用量无效',unsupported_currency:'不支持的计价币种',missing_snapshot:'缺少价格快照',partial:'部分任务费用不可计算'}[value]||'未记录');
const normalizeSeed=value=>{
 if(value===null||value===undefined||String(value).trim()==='')return null;
 const seed=Number(value);
 return Number.isSafeInteger(seed)&&seed>=0?seed:null;
};
// Retain provenance labels for historical reports after remote execution removal.
const executionLocationLabel=value=>value==='bridge'?'历史执行设备（已停用）':value==='runner'?'本地 Runner':'本机执行';
let pendingDraft=null; // Whitelisted, server-returned configuration only; credentials never enter this handoff.

export default {components:{SvgIcon,RunProgress,ExecutionSourceSelector,RunnerExecutionSelector,ModuleGuideCard},setup(){
 const app=useApp(),{state,route}=app;
 const step=ref(1),connected=ref(false),connectionStatus=ref('尚未检查'),mode=ref('models'),form=reactive(defaultForm());
 if(pendingDraft&&pendingDraft.owner===state.user?.id)Object.assign(form,pendingDraft.form);pendingDraft=null;
 const duel=reactive({a:models[0],b:models[1],agentA:agents[0].id,agentB:agents[1].id,datasetId:'cryptobench-sc-v4',version:'4.2.0',budget:'standard',scope:'sample',seed:42});
 const credentials=reactive({main:'',a:'',b:''}),busy=ref(false),draftMode=ref(false),runLoading=ref(false);
 const dockerRuntime=ref({state:'checking',dockerEnabled:false,dockerAvailable:false,message:'正在检查 Docker 环境',allowedImages:[],limits:{}});
 const dockerCapability=computed(()=>state.executionSources?.find(source=>source.id==='docker'));
 const gatewayRuntime=ref({enabled:false,providers:[]}),executionOptionsError=ref('');
 const runners=ref([]),pairing=ref(null),runnerLoading=ref(false);
 const gatewayProvider=computed(()=>gatewayRuntime.value.providers?.find(p=>p.id===form.gatewayProviderId));
 const selectedRunner=computed(()=>runners.value.find(item=>item.id===form.runnerId));
 const executionTarget=computed(()=>form.source==='runner'?'本地 Runner':form.source==='docker'?'Docker 沙箱':'Agent HTTP 服务');
 const executionTargetDetail=computed(()=>form.source==='runner'?selectedRunner.value?.displayName||'请选择 Runner':form.source==='docker'?form.image:form.endpoint);
 const dockerImageReady=computed(()=>{
  if(!form.image)return false;
  const allowed=dockerRuntime.value.allowedImages||[];
  return !allowed.length||allowed.some(item=>item.name===form.image&&item.available);
 });
 const canCheck=computed(()=>form.source==='runner'?!!form.runnerId:form.source!=='docker'||(dockerRuntime.value.dockerAvailable&&dockerImageReady.value));
 const seedValid=computed(()=>normalizeSeed(form.seed)!==null);
 const seedError=computed(()=>seedValid.value?'':'请输入大于或等于 0 的整数随机种子');
 const path=computed(()=>route.value.split('?')[0]),reportId=computed(()=>path.value.startsWith('/report/')?path.value.slice('/report/'.length):null);
 const report=ref(null),reportLoading=ref(false),reportError=ref(null),reportBusy=ref(false);
 let reportAbort=null,reportRequest=0,runRouteRequest=0,alive=true;
 const allDatasets=computed(()=>app.getDatasets()),selectedDataset=computed(()=>allDatasets.value.find(d=>d.id===form.datasetId&&d.version===form.version)||datasets[0]);
 const duelDataset=computed(()=>allDatasets.value.find(d=>d.id===duel.datasetId&&d.version===duel.version)||datasets[0]);
 const pending=computed(()=>{const q=new URLSearchParams(route.value.split('?')[1]);return allDatasets.value.find(d=>d.id===q.get('dataset')&&(!q.get('version')||d.version===q.get('version'))&&d.executionReady===false);});
 const agentModels=ref([]),modelChoices=computed(()=>gatewayProvider.value?.models?.length?gatewayProvider.value.models:[...new Set([...models,...agentModels.value,...state.connections.map(c=>c.model),form.model])]);
 const logs=computed(()=>state.runLogs||[]),run=computed(()=>{const requested=new URLSearchParams(route.value.split('?')[1]).get('run');return !draftMode.value&&(!requested||requested===state.activeRun?.runId)&&state.activeRun?.kind===(path.value==='/arena'?'pk':'evaluation')?state.activeRun:null;});
 function clearCredentials(){form.token='';form.gatewayKey='';for(const key of Object.keys(credentials))credentials[key]='';}
 function sourceSupported(value){return value==='local'||value==='runner'||(value==='docker'&&dockerCapability.value?.supported===true);}
 watch(()=>state.user?.id,()=>{clearCredentials();Object.assign(form,defaultForm());connected.value=false;connectionStatus.value='尚未检查';},{flush:'sync'});
 async function loadReport(){
  reportAbort?.abort();const own=++reportRequest,id=reportId.value,user=state.user?.id;report.value=null;reportError.value=null;
  if(!id){reportLoading.value=false;return;}
  reportLoading.value=true;const controller=new AbortController();reportAbort=controller;
  try{const result=await app.api('/api/reports/'+encodeURIComponent(id),{signal:controller.signal});if(!result||Array.isArray(result)||result.id!==id)throw Error('报告响应无效，请稍后重试');if(alive&&own===reportRequest&&id===reportId.value&&user===state.user?.id)report.value=result;}
   catch(error){if(alive&&own===reportRequest&&error.name!=='AbortError')reportError.value={status:error.status,message:error.status===401?'请登录后查看这份报告。':error.status===403?'当前账号没有查看权限。':error.status===404?'报告不存在或你没有查看权限。':error.message||'暂时无法加载报告，请重试。'};}
  finally{if(alive&&own===reportRequest)reportLoading.value=false;}
 }
 watch([reportId,()=>state.user?.id],loadReport,{immediate:true,flush:'sync'});
 async function restoreRoute(){
  const own=++runRouteRequest;
  if(!['/evaluate','/arena'].includes(path.value))return;
  const q=new URLSearchParams(route.value.split('?')[1]);draftMode.value=q.has('new');
  if(draftMode.value){
   const requestedSource=q.get('source');
   if(['local','runner','docker'].includes(requestedSource)&&sourceSupported(requestedSource))form.source=requestedSource;
   const requestedRunnerId=q.get('runnerId');
   if(form.source==='runner'&&requestedRunnerId)form.runnerId=requestedRunnerId;
  }
  const d=allDatasets.value.find(item=>item.id===q.get('dataset')&&(!q.get('version')||item.version===q.get('version')));
  if(d&&d.executionReady!==false){form.datasetId=d.id;form.version=d.version;duel.datasetId=d.id;duel.version=d.version;}
  if(draftMode.value){step.value=1;return;}
  if(!state.user){step.value=1;return;}
  const id=q.get('run');runLoading.value=true;if(id)step.value=4;
  try{if(id)await app.runState.restore(id);else if(!state.activeRun)await app.runState.restore();else await app.runState.refresh();}
  finally{if(alive&&own===runRouteRequest){runLoading.value=false;step.value=id||run.value?4:1;}}
 }
 watch([route,()=>state.user?.id],restoreRoute,{immediate:true});
 watch(()=>state.executionSources,sources=>{
  const requested=new URLSearchParams(route.value.split('?')[1]).get('source');
  if(draftMode.value&&requested==='docker'&&sources.some(source=>source.id==='docker'&&source.supported))form.source='docker';
  if(form.source==='docker'&&!sources.some(source=>source.id==='docker'&&source.supported)){form.source='local';invalidate();}
 },{deep:true});
 function datasetValue(value,target){[target.datasetId,target.version]=value.split('@');}
 function invalidate(){connected.value=false;agentModels.value=[];connectionStatus.value='配置已变更，请重新检查';}
 function executionChanged(){clearCredentials();if(form.source!=='docker')form.gatewayProviderId='';if(form.source!=='runner')form.runnerId='';invalidate();}
 function gatewayChanged(){form.gatewayKey='';if(gatewayProvider.value?.models?.length&&!gatewayProvider.value.models.includes(form.model))form.model=gatewayProvider.value.models[0];invalidate();}
 function savedConnection(event){const c=state.connections.find(x=>x.id===event.target.value);if(c){Object.assign(form,{name:c.name,endpoint:c.url,model:c.model});form.token='';invalidate();}}
 async function loadDockerRuntime(){
  if(!state.user)return;
  if(!sourceSupported('docker')){
   dockerRuntime.value={state:'disabled',dockerEnabled:false,dockerAvailable:false,message:'本部署未启用服务器 Docker，请使用本地 Runner',allowedImages:[],limits:{}};
   if(form.source==='docker'){form.source='local';invalidate();}
   return;
  }
  dockerRuntime.value={state:'checking',dockerEnabled:true,dockerAvailable:false,message:'正在检查 Docker 环境',allowedImages:[],limits:{}};
  try{
   const result=await app.api('/api/agent/runtime');
   if(!alive)return;
   dockerRuntime.value={...result,state:result.state||(result.dockerAvailable?'available':result.dockerEnabled?'unavailable':'disabled')};
   const images=Array.isArray(result.allowedImages)?result.allowedImages:[];
   if(images.length&&!images.some(item=>item.name===form.image&&item.available)){
    const firstAvailable=images.find(item=>item.available);
    if(firstAvailable)form.image=firstAvailable.name;
   }
  }catch(err){
   if(alive)dockerRuntime.value={state:'unavailable',dockerEnabled:true,dockerAvailable:false,message:err.message||'无法检查 Docker 环境',allowedImages:[],limits:{}};
  }
 }
 async function loadExecutionOptions(){
  if(!state.user)return;const user=state.user.id;
  const results=await Promise.allSettled([app.api('/api/agent/gateway'),loadDockerRuntime()]);
  if(!alive||state.user?.id!==user)return;
  if(results[0].status==='fulfilled')gatewayRuntime.value=results[0].value;
  executionOptionsError.value=results[0].status==='rejected'?results[0].reason.message:'';
 }
 async function loadRunners(){
  if(!state.user)return;runnerLoading.value=true;try{runners.value=await app.api('/api/runners');if(!runners.value.some(item=>item.id===form.runnerId))form.runnerId=(runners.value.find(item=>item.online)||runners.value[0])?.id||'';}catch(error){executionOptionsError.value=error.message;}finally{runnerLoading.value=false;}
 }
 async function createPairing(){try{pairing.value=await app.api('/api/runners/pair',{method:'POST'});app.toast('配对码已生成，十分钟内有效');}catch(error){app.toast(error.message);}}
 watch(()=>state.user?.id,id=>{gatewayRuntime.value={enabled:false,providers:[]};if(id){loadExecutionOptions();loadRunners();}},{immediate:true});
 async function checkConnection(){
  if(!state.user){app.toast('请先登录后测试 Agent');app.navigate('/login');return;}
  const user=state.user.id;
  try{
   if(form.source==='runner'){
    await loadRunners();
    if(!runners.value.length)throw Error('当前登录账号没有已配对的 Runner，请使用当前账号重新配对');
    const selected=runners.value.find(item=>item.id===form.runnerId);
    if(!selected||!selected.online)throw Error('Runner 不在线，请先启动本地 Runner');
    const advertised=Array.isArray(selected.agents?.profiles)?selected.agents.profiles.filter(item=>item&&item.model):[];
    agentModels.value=[...new Set(advertised.map(item=>item.model))];
    if(agentModels.value.length&&!agentModels.value.includes(form.model))form.model=agentModels.value[0];
    const profile=advertised.find(item=>item.model===form.model)||advertised[0];
    if(profile?.name)form.name=profile.name;
    connected.value=true;connectionStatus.value='Runner 在线 · '+selected.displayName;form.agentVersion=profile?.version||selected.runnerVersion||'unknown';
    return;
   }
   const body=form.source==='docker'?{source:'docker',image:form.image}:{source:'local',endpoint:form.endpoint,token:form.token};
   const result=await app.api('/api/agent/check',{method:'POST',body});
   if(!alive||state.user?.id!==user)return;
   const advertised=Array.isArray(result.capabilities?.models)?result.capabilities.models.filter(Boolean):[];
   agentModels.value=advertised;
   if(!gatewayProvider.value&&advertised.length&&!advertised.includes(form.model))form.model=advertised[0];
   connected.value=true;connectionStatus.value='已连接 · '+(result.health?.version||'Agent');form.agentVersion=result.health?.version||result.capabilities?.agentVersion||'';
  }catch(err){
   if(alive&&state.user?.id===user){connected.value=false;connectionStatus.value=err.message||'Agent 连接失败';}
  }
 }
 async function focusStepPanel(){
  await nextTick();
  const panel=document.querySelector('.evaluate-card > section');
  if(!panel)return;
  const reduceMotion=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  panel.scrollIntoView({behavior:reduceMotion?'auto':'smooth',block:'start'});
  const heading=panel.querySelector('h2,h3');
  if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
 }
 async function showStep(value){step.value=value;await focusStepPanel();}
 function previousStep(){if(step.value>1&&!busy.value)showStep(step.value-1);}
 async function next(){
  if(step.value===1&&(!connected.value||!form.name.trim())){app.toast('请先完成 Agent 连接检查');return;}
  if(step.value===2&&!seedValid.value){
   app.toast(seedError.value);
   await nextTick();
   document.getElementById('evaluation-seed')?.focus();
   return;
  }
  if(step.value===3){begin('evaluation',{...form});return;}
  await showStep(step.value+1);
 }
 function trackCreated(created){app.runState.track(created);clearCredentials();draftMode.value=false;if(created.kind==='evaluation')step.value=4;app.navigate((created.kind==='pk'?'/arena':'/evaluate')+'?run='+encodeURIComponent(created.runId));nextTick(focusStepPanel);}
 async function begin(kind,config){
  if(!state.user){app.toast('请先登录后开始真实测评');app.navigate('/login');return;}
  const d=allDatasets.value.find(item=>item.id===config.datasetId&&item.version===config.version);
  if(!d||d.executionReady===false){app.toast('该题库尚未绑定服务端验证器');return;}
  const seed=normalizeSeed(config.seed);
  if(seed===null){app.toast('随机种子必须是大于或等于 0 的整数');return;}
  const user=state.user.id;busy.value=true;
  try{const body={kind,datasetId:config.datasetId,version:config.version,budget:config.budget,scope:config.scope,source:config.source||'local',model:config.model,agentName:config.name,players:config.players,seed};
   if(config.source==='docker')body.image=config.image;else if(config.source==='runner')body.runnerId=config.runnerId;else{body.endpoint=config.endpoint;body.token=config.token;}
   if(config.source==='docker'&&config.gatewayProviderId){body.gateway={providerId:config.gatewayProviderId};if(!config.gatewayKey)throw Error('请提供本次运行的模型 API Key');body.gateway.apiKey=config.gatewayKey;}
   const created=await app.api('/api/runs',{method:'POST',body});if(alive&&state.user?.id===user)trackCreated(created);}
  catch(err){if(alive&&state.user?.id===user)app.toast(err.message);}finally{busy.value=false;}
 }
 function startPk(){
  if(!connected.value){app.toast('请先检查本页的 Agent 连接');return;}
  const players=mode.value==='models'?[{agent:'CryptoAgent 标准模板',agentVersion:form.agentVersion||'unknown',tools:['Python','差分验证器'],model:duel.a,label:duel.a,endpoint:form.endpoint,token:form.token},{agent:'CryptoAgent 标准模板',agentVersion:form.agentVersion||'unknown',tools:['Python','差分验证器'],model:duel.b,label:duel.b,endpoint:form.endpoint,token:form.token}]:[duel.agentA,duel.agentB].map(id=>{const a=agents.find(x=>x.id===id);return {agent:a.name,agentVersion:a.version,tools:['Python','差分验证器'],model:a.model,label:a.name,endpoint:form.endpoint,token:form.token};});
  if(players[0].label===players[1].label){app.toast('请选择两个不同的参赛方');return;}
  begin('pk',{datasetId:duel.datasetId,version:duel.version,budget:duel.budget,seed:duel.seed,scope:duel.scope,source:form.source,image:form.image,model:players.map(p=>p.model).join(' vs '),players,endpoint:form.endpoint,token:form.token,name:mode.value==='models'?'模型 PK':'Agent PK'});
 }
 function newRun(){
  const current=run.value||state.activeRun,config=current?.config||{},participant=config.participants?.[0];
  Object.assign(form,defaultForm(),{name:config.agentName||participant?.agent||'我的密码分析 Agent',gatewayProviderId:config.gateway?.providerId||'',source:current?.source||config.source||'local',runnerId:config.runnerId||current?.runnerId||form.runnerId||'',image:config.image||defaultForm().image,endpoint:config.endpoint||participant?.endpoint||defaultForm().endpoint,model:participant?.model||current?.model||models[0],datasetId:current?.datasetId||form.datasetId,version:current?.version||form.version,budget:current?.budget||form.budget,scope:current?.scope||form.scope,seed:current?.seed??42});
  clearCredentials();pendingDraft=path.value!=='/evaluate'?{owner:state.user?.id,form:{...form,token:''}}:null;draftMode.value=true;step.value=1;invalidate();app.navigate('/evaluate?new=1');
 }
 function credentialBody(){const values={};for(const [key,token] of Object.entries(credentials))if(token)values[key]={token};return {credentials:values};}
 async function continueRun(action){
  const current=run.value;if(!current||!state.user)return;const user=state.user.id,id=current.runId;busy.value=true;
  try{const next=await app.api('/api/runs/'+encodeURIComponent(id)+'/'+action,{method:'POST',body:credentialBody()});if(alive&&state.user?.id===user)trackCreated(next);}
  catch(err){if(alive&&state.user?.id===user){app.toast(err.message);await app.runState.refresh();}}finally{busy.value=false;}
 }
 const retryRun=()=>continueRun('retry'),resumeRun=()=>continueRun('resume');
 async function cancelRun(){if(!run.value)return;busy.value=true;try{await app.api('/api/runs/'+encodeURIComponent(run.value.runId)+'/cancel',{method:'POST'});await app.runState.refresh();}catch(err){app.toast(err.message);}finally{busy.value=false;}}
 function json(){if(!report.value)return;const {permissions,...payload}=report.value;downloadFile(payload.id+'.json',JSON.stringify({schema:payload.schema||'cryptobench-run-v1',...payload},null,2));}
 function reportCsv(){const r=report.value;if(r)downloadFile(r.id+'.csv',csv(reportCsvRows(r)),'text/csv');}
 function reportAction(action){
  const r=report.value,user=state.user?.id;if(!r?.permissions?.[action==='sync'?'canSync':'canPublish'])return;
  app.confirm(action==='sync'?'主动同步报告':'公开报告',action==='sync'?'同步后报告仍保持私有，服务端会记录这次操作。':'公开后可通过报告链接查看；只有模型调用、供应商用量和费用均由平台网关核验的记录才进入正式榜单。',action,async()=>{
   if(!alive||state.user?.id!==user||report.value?.id!==r.id)return;reportBusy.value=true;
   try{await app.api('/api/reports/'+encodeURIComponent(r.id)+'/'+action,{method:'POST'});if(alive&&state.user?.id===user&&reportId.value===r.id){await loadReport();app.toast(action==='sync'?'已同步，报告仍为私有':'报告已公开');}}
   catch(err){if(alive&&state.user?.id===user)app.toast(err.message);}finally{reportBusy.value=false;}
  });
 }
 const sync=()=>reportAction('sync'),publish=()=>reportAction('publish');
 const evidenceExample=r=>JSON.stringify(r.results?.[0]||{},null,2);
 const categories=computed(()=>report.value?alignedCategories(report.value):[]);
 const timing=r=>timeMetrics(r,report.value);
 onMounted(()=>app.runState.attach());
 onUnmounted(()=>{alive=false;reportRequest++;reportAbort?.abort();clearCredentials();app.runState.detach();});
 return {state,route,path,report,reportLoading,reportError,reportBusy,loadReport,step,connected,connectionStatus,mode,form,duel,credentials,busy,runLoading,draftMode,dockerRuntime,gatewayRuntime,gatewayProvider,selectedRunner,executionTarget,executionTargetDetail,executionOptionsError,runners,pairing,runnerLoading,canCheck,seedError,seedValid,loadExecutionOptions,loadRunners,createPairing,executionChanged,gatewayChanged,models,agents,allDatasets,selectedDataset,duelDataset,pending,modelChoices,run,logs,budgetName,usageLabel,usageSourceLabel,costStatusLabel,executionLocationLabel,datasetValue,invalidate,savedConnection,checkConnection,next,previousStep,begin,startPk,newRun,retryRun,resumeRun,cancelRun,json,reportCsv,sync,publish,categories,timing,secondsText,categoryText,evidenceExample,executionSourceLabel,refreshRun:app.runState.refresh,window:globalThis.window};
},template:`<div v-if="pending && path!=='/report'" class="container page" data-execution-pending><h1>真实测评暂不可用</h1><section class="card card-pad"><h2>{{pending.name}}</h2><p>题库已导入，可浏览完整题干和下载公开附件；当前尚未绑定服务端任务目录与验证器。</p><a class="btn primary" :href="'#/datasets/'+pending.id+'?version='+pending.version">浏览题库与下载</a></section></div>
<div v-else-if="path==='/evaluate'" class="container page evaluate-page"><div class="page-header"><div><h1>开始测评</h1><p>选择执行来源，配置 Agent 与测评条件。</p><a class="text-link evaluate-back-link" href="#/tools">返回测评工具</a></div><div class="module-header-actions"><ModuleGuideCard href="#/readme?file=downloads%2Fevaluate%2FQUICKSTART.md" title="开始测评使用教程" description="选择来源 · 检查连接 · 确认任务 · 查看结果"/></div></div><div class="demo-banner"><SvgIcon name="info" :size="16"/>执行位置由所选来源决定，结果由服务端验证</div><div class="evaluate-card"><div class="steps" role="list" aria-label="测评进度"><div v-for="(name,i) in ['Agent 接入','任务与条件','确认配置','执行与结果']" :key="i" role="listitem" class="step" :class="{active:step===i+1,done:step>i+1}" :aria-current="step===i+1?'step':null"><span>{{step>i+1?'✓':i+1}}</span>{{name}}</div></div><section class="card card-pad evaluation-step-panel">
 <template v-if="step===1"><h2 class="form-section-title"><SvgIcon name="server" :size="20"/>接入你的 Agent</h2><div class="stack"><ExecutionSourceSelector v-model="form.source" :runners="runners" :docker-runtime="dockerRuntime" @change="executionChanged"/><p v-if="executionOptionsError" class="inline-note" role="status">{{executionOptionsError}}</p><RunnerExecutionSelector v-if="form.source==='runner'" v-model="form.runnerId" :runners="runners" :loading="runnerLoading" @change="invalidate"/><div v-if="form.source==='docker'" class="callout"><SvgIcon name="shield" :size="18"/><span>服务端会为本次测评创建临时容器。{{dockerRuntime.message}}<br><small v-if="dockerRuntime.limits?.memory">限制：{{dockerRuntime.limits.cpus}} CPU · {{dockerRuntime.limits.memory}} · {{dockerRuntime.limits.pids}} PID</small></span></div><div v-if="state.connections.length&&form.source==='local'" class="field"><label>使用已保存的连接</label><select id="saved-connection" @change="savedConnection"><option value="">手动填写</option><option v-for="c in state.connections" :key="c.id" :value="c.id">{{c.name}}</option></select></div><div v-if="form.source!=='runner'" class="field"><label>Agent 名称</label><input aria-label="Agent 名称" data-form="name" v-model="form.name" @input="invalidate" required></div><div v-if="form.source==='local'" class="field"><label>Agent 服务地址</label><input aria-label="Agent 服务地址" data-form="endpoint" type="url" v-model="form.endpoint" @input="invalidate"></div><div v-else-if="form.source==='docker'" class="field"><label for="docker-image">Docker 镜像</label><select v-if="dockerRuntime.allowedImages?.length" id="docker-image" v-model="form.image" @change="invalidate"><option v-for="item in dockerRuntime.allowedImages" :key="item.name" :value="item.name" :disabled="!item.available">{{item.name}}{{item.available?'':' · 未找到'}}</option></select><input v-else id="docker-image" aria-label="Docker 镜像" v-model="form.image" placeholder="cryptobench-mock-agent:local" @input="invalidate"></div><div class="two-col"><div class="field"><label>绑定模型</label><select aria-label="绑定模型" data-form="model" v-model="form.model" @change="invalidate"><option v-for="m in modelChoices" :key="m" :value="m">{{m}}</option></select></div><div v-if="form.source==='local'" class="field"><label>访问凭证（可选）</label><input aria-label="访问凭证" type="password" autocomplete="off" placeholder="仅当前输入，不保存" v-model="form.token"></div></div><div v-if="form.source==='docker'&&gatewayRuntime.enabled" class="stack"><div class="field"><label for="gateway-provider">模型网关</label><select id="gateway-provider" v-model="form.gatewayProviderId" @change="gatewayChanged"><option value="">不使用模型网关</option><option v-for="provider in gatewayRuntime.providers" :key="provider.id" :value="provider.id">{{provider.name||provider.id}}</option></select></div><div v-if="form.gatewayProviderId" class="field"><label for="gateway-key">本次运行的模型 API Key</label><input id="gateway-key" type="password" autocomplete="off" v-model="form.gatewayKey"><p class="inline-note">仅用于当前运行，刷新或离开页面后清空；恢复运行时需重新输入。</p></div></div><div class="row"><button class="btn" data-check-connection @click="checkConnection" :disabled="!canCheck"><SvgIcon name="refresh" :size="16"/>检查{{form.source==='runner'?' Runner':form.source==='docker'?' Docker 沙箱':'本地 Agent'}}</button><span id="connection-status" class="inline-note">{{connectionStatus}}</span></div><p class="inline-note">访问凭证仅用于当前输入，不会保存或随报告上传。</p></div></template>
 <template v-else-if="step===2">
  <h2 class="form-section-title"><SvgIcon name="layers" :size="20"/>选择任务与执行条件</h2>
  <div class="stack">
   <div class="field"><label>测评集与固定版本</label><select aria-label="测评集" data-form="datasetId" :value="form.datasetId+'@'+form.version" @change="datasetValue($event.target.value,form)"><option v-for="d in allDatasets" :key="d.id+'@'+d.version" :value="d.id+'@'+d.version" :disabled="d.executionReady===false">{{d.name}} · v{{d.version}}{{d.executionReady===false?' · 执行待接入':''}}</option></select></div>
   <div class="two-col">
    <div class="field"><label>预算方案</label><select aria-label="预算方案" data-form="budget" v-model="form.budget"><option value="standard">{{budgetName('standard')}}</option><option value="extended">{{budgetName('extended')}}</option></select></div>
    <div class="field"><label>任务范围</label><select aria-label="任务范围" data-form="scope" v-model="form.scope"><option value="full">完整测评 · 可申请入榜</option><option value="sample">快速体验 · 最多 8 项</option></select></div>
   </div>
   <div class="field"><label for="evaluation-seed">随机种子</label><input id="evaluation-seed" type="number" min="0" step="1" required v-model.number="form.seed" :aria-invalid="!seedValid" aria-describedby="evaluation-seed-help"><small id="evaluation-seed-help" :class="{'field-error':!seedValid}">{{seedValid?'需要复现同一批任务时，请保留相同种子':seedError}}</small></div>
   <div class="callout"><SvgIcon name="info" :size="18"/>同一测评集、版本、任务范围与预算才可直接比较。快速体验结果仅用于调试。</div>
  </div>
 </template>
 <template v-else-if="step===3"><h2 class="form-section-title"><SvgIcon name="check" :size="20"/>确认本次实验</h2><div class="two-col"><div><h3>{{form.name}}</h3><p style="margin:10px 0">{{form.model}}</p><p class="mono" data-confirm-target>{{executionTargetDetail}}</p><div class="divider"></div><p class="inline-note">结果默认私有，完成后可导出或主动同步。</p></div><dl class="info-list"><div><dt>测评集 / 版本</dt><dd>{{selectedDataset.name}} · {{selectedDataset.version}}</dd></div><div><dt>预算</dt><dd>{{budgetName(form.budget)}}</dd></div><div><dt>任务 / 随机种子</dt><dd>{{form.scope==='sample'?Math.min(8,selectedDataset.tasks):selectedDataset.tasks}} 项 / {{form.seed}}</dd></div><div><dt>验证器 / 工具</dt><dd>服务端验证器 / Agent 能力</dd></div><div><dt>执行来源</dt><dd data-confirm-location>{{executionTarget}}</dd></div></dl></div></template>
 <div v-else-if="!run" class="empty"><p>{{runLoading?"正在恢复实验状态":"尚未创建实验"}}</p><p v-if="state.runNetworkError" role="alert">{{state.runNetworkError}}</p><button class="btn" data-new-run @click="newRun">创建实验</button></div><RunProgress v-else :run="run" :logs="logs" :network-error="state.runNetworkError" :credentials="credentials" :busy="busy" @cancel="cancelRun" @resume="resumeRun" @retry="retryRun" @new="newRun" @refresh="refreshRun"/>
 <template v-if="step<4"><div class="divider"></div><div class="row between"><button class="btn" data-eval-back :disabled="step===1||busy" @click="previousStep">上一步</button><button class="btn primary" data-eval-next :disabled="busy||(step===2&&!seedValid)" @click="next">{{step===3?'开始真实测评':'下一步'}} <SvgIcon name="arrow" :size="16"/></button></div></template></section></div></div>
<div v-else-if="path==='/arena'" class="container page"><div class="page-header"><div><h1>PK 竞技</h1><p>相同任务与预算，对比模型或 Agent。</p></div></div><div class="demo-banner"><SvgIcon name="info" :size="16"/>测评在本机执行，结果由服务端验证</div><section class="card card-pad stack" style="margin-bottom:20px"><h3>对决 Agent 连接</h3><div class="two-col"><div class="field"><label for="pk-endpoint">Agent 服务地址</label><input id="pk-endpoint" type="url" v-model="form.endpoint" @input="invalidate"></div><div class="field"><label for="pk-token">访问凭证（可选）</label><input id="pk-token" type="password" autocomplete="off" v-model="form.token" @input="invalidate"></div></div><div class="row"><button class="btn" @click="checkConnection">检查连接</button><span>{{connectionStatus}}</span></div></section><div class="row between"><div class="pill-switch"><button data-pk-mode="models" :class="{active:mode==='models'}" :disabled="run?.status==='running'" @click="mode='models'">模型 PK</button><button data-pk-mode="agents" :class="{active:mode==='agents'}" :disabled="run?.status==='running'" @click="mode='agents'">Agent PK</button></div><span class="inline-note">{{mode==='models'?'相同标准 Agent 模板与工具，仅切换模型':'各自 Agent 与绑定模型；报告保留工具条件'}}</span></div><div class="arena-setup"><template v-for="(side,i) in ['a','b']" :key="side"><div class="card arena-player" :class="{second:i===1}"><div class="player-label"><span class="player-avatar" aria-hidden="true">{{side.toUpperCase()}}</span>参赛方 {{side.toUpperCase()}}</div><h3 style="margin-bottom:18px">{{mode==='models'?'选择参赛模型':'选择参赛 Agent'}}</h3><div class="field"><label>{{mode==='models'?'模型':'Agent'}}</label><select v-if="mode==='models'" :aria-label="'参赛方 '+side.toUpperCase()" :data-duel="side" v-model="duel[side]" :disabled="run?.status==='running'"><option v-for="m in models" :key="m">{{m}}</option></select><select v-else :aria-label="'参赛方 '+side.toUpperCase()" :data-duel="i?'agentB':'agentA'" v-model="duel[i?'agentB':'agentA']" :disabled="run?.status==='running'"><option v-for="a in agents" :key="a.id" :value="a.id">{{a.name}} · {{a.model}}</option></select></div><p class="inline-note" style="margin-top:14px">{{mode==='models'?'CryptoAgent 标准模板 · Python / 差分验证器':'Agent 工具配置将随报告独立记录'}}</p></div><div v-if="i===0" class="arena-vs">VS</div></template></div><section class="card card-pad"><h3 style="margin-bottom:20px">测评条件</h3><div class="arena-conditions"><div class="field"><label>测评集与版本</label><select aria-label="测评集" data-duel="datasetId" :value="duel.datasetId+'@'+duel.version" :disabled="run?.status==='running'" @change="datasetValue($event.target.value,duel)"><option v-for="d in allDatasets" :key="d.id+'@'+d.version" :value="d.id+'@'+d.version" :disabled="d.executionReady===false">{{d.name}} · v{{d.version}}</option></select></div><div class="field"><label>预算方案</label><select aria-label="PK 预算" data-duel="budget" v-model="duel.budget" :disabled="run?.status==='running'"><option value="standard">标准预算</option><option value="extended">扩展预算</option></select></div><div class="field"><label>任务范围</label><select aria-label="PK 任务范围" data-duel="scope" v-model="duel.scope" :disabled="run?.status==='running'"><option value="sample">快速体验 · 最多 8 项</option><option value="full">完整测评</option></select></div><div class="field"><label>任务 / 种子</label><input aria-label="PK 随机种子" type="number" step="1" v-model.number="duel.seed"></div></div><div class="arena-controls"><button class="btn primary large" data-start-pk :disabled="run?.status==='running'" @click="startPk"><SvgIcon name="swords" :size="18"/>开始真实对决</button></div><p class="section-note" style="justify-content:center">按任务通过率判断胜负；同分为平局，时间与费用单独展示。</p></section><section v-if="run" class="card card-pad arena-result"><RunProgress :run="run" :logs="logs" :network-error="state.runNetworkError" :credentials="credentials" :busy="busy" @cancel="cancelRun" @resume="resumeRun" @retry="retryRun" @new="newRun" @refresh="refreshRun"/></section></div>
<div v-else-if="reportLoading" class="container page" data-report-loading role="status">正在加载报告…</div>
<div v-else-if="reportError" class="container page"><div class="card empty" data-report-error><h1>无法查看报告</h1><p>{{reportError.message}}</p><a v-if="reportError.status===401" class="btn" href="#/login">登录账号</a><button class="btn primary" @click="loadReport">重试加载</button></div></div>
<div v-else-if="report" class="container page"><div class="page-header"><div><h1>{{report.kind==='pk'?'PK 报告':'测评报告'}}</h1><p>{{report.id}} · {{report.date}}</p></div><div class="header-actions"><button class="btn small" data-report-json @click="json"><SvgIcon name="download" :size="15"/>JSON</button><button class="btn small" data-report-csv @click="reportCsv">CSV</button><button class="btn small" data-print @click="window.print()">打印 / PDF</button></div></div><div class="demo-banner"><SvgIcon name="info" :size="16"/>服务端结果 · 公开前需完成验证</div><div class="toolbar"><div class="row"><span class="badge gray">{{report.published?'已公开':report.synced?'已同步 · 私有':'未同步 · 私有'}}</span><span class="badge gray">{{report.scope==='full'?'完整测评':'快速体验'}}</span><span class="badge blue">{{executionSourceLabel(report.source)}}</span><span class="badge gray" data-report-location>{{executionLocationLabel(report.executorType)}}</span></div><div class="row"><button v-if="report.permissions?.canSync" class="btn small" data-sync-report :disabled="reportBusy" @click="sync"><SvgIcon name="refresh" :size="14"/>{{report.synced?'已同步':'主动同步'}}</button><button v-if="report.permissions?.canPublish" class="btn small primary" data-publish-report :disabled="reportBusy" @click="publish">{{report.published?'已公开':'公开并提交验证榜单'}}</button></div></div><template v-if="report.kind==='pk'"><div class="result-title"><h2>{{report.winner==='tie'?'本轮平局':report.winner+' 获胜'}}</h2><p>胜负依据：相同任务与预算下的任务通过率</p></div><div class="two-col"><div v-for="c in report.competitors" :key="c.label" class="card card-pad" :class="{winner:report.winner===c.label}"><p class="eyebrow">{{c.agent}}</p><h2>{{c.model}}</h2><div class="score" style="font-size:38px;margin-top:20px">{{Number(c.score||0).toFixed(1)}}%</div><p>{{c.passed}} / {{report.total}} 任务通过</p><div class="divider"></div><p class="inline-note">平均每题耗时 {{secondsText(timing(c).averageTimeSeconds)}} · 累计 {{secondsText(timing(c).totalTimeSeconds)}} · 费用 {{c.cost==null?'—':'$'+c.cost}} · 服务端结果</p><p class="inline-note" style="margin-top:8px">模型用量 · {{usageLabel(c.usage)}}</p><p class="inline-note" style="margin-top:8px">Agent v{{c.agentVersion}} · {{(c.tools||[]).join(' / ')}}</p></div></div></template><div v-else class="four-col"><div v-for="item in [['任务通过率',Number(report.score||0).toFixed(1)+'%','主要比较指标'],['通过任务',report.passed+' / '+report.total,'验证器判定'],['平均每题耗时',secondsText(timing(report).averageTimeSeconds),'累计 '+secondsText(timing(report).totalTimeSeconds)],['模型费用',report.cost==null?'—':'$'+report.cost,'服务端价格表']]" :key="item[0]" class="card stat-card"><div class="label">{{item[0]}}</div><div class="value">{{item[1]}}</div><small>{{item[2]}}</small></div></div><div class="callout report-usage" style="margin-top:18px"><SvgIcon name="activity" :size="18"/><span><strong>模型用量</strong> · {{usageLabel(report.usage)}}<br><span data-report-usage-source>用量来源：{{usageSourceLabel(report.usageSource)}}</span><br><span data-report-cost-status>费用状态：{{costStatusLabel(report.costStatus)}}<template v-if="report.costStatus==='partial'">（{{(report.costStatuses||[]).map(costStatusLabel).join('、')}}）</template></span><br><span data-report-pricing>计价版本：{{report.pricingVersion||'未记录'}} · {{report.costCurrency||'币种未记录'}}</span><small v-if="['agent_reported','device_reported','device_gateway_reported'].includes(report.usageSource)"><br>设备与 Agent 上报的用量未经平台独立核验。</small></span></div><div class="report-grid" style="margin-top:24px"><section class="stack"><div class="card card-pad"><h3>任务结果与验证证据</h3><p class="inline-note" style="margin:8px 0 20px">服务端任务结果与验证证据。</p><div class="table-scroll"><table><thead><tr><th>任务类别</th><th>通过 / 总数 · 通过率{{report.kind==='pk'?' · A':''}}</th><th v-if="report.kind==='pk'">通过 / 总数 · 通过率 · B</th></tr></thead><tbody><tr v-for="c in categories" :key="c.name"><td>{{c.name}}</td><td>{{categoryText(c.a)}}</td><td v-if="report.kind==='pk'">{{categoryText(c.b)}}</td></tr></tbody></table></div><details style="margin-top:20px"><summary class="text-link">查看结构化证据示例</summary><pre class="code-block">{{evidenceExample(report)}}</pre></details></div><div class="callout"><SvgIcon name="info" :size="18"/>通过率仅在相同任务、版本与预算下比较。</div></section><aside class="card card-pad"><details class="report-config"><summary>复现配置</summary><dl class="info-list"><div><dt>测评集</dt><dd>{{report.datasetId}}</dd></div><div><dt>数据版本</dt><dd>{{report.version}}</dd></div><div><dt>Agent / 模型</dt><dd>{{report.agent}}<br>{{report.model}}</dd></div><div><dt>预算</dt><dd>{{budgetName(report.budget)}}</dd></div><div><dt>种子 / 验证器</dt><dd>{{report.seed??'未记录'}} / {{report.evaluatorVersion||'未记录'}}</dd></div></dl></details><a class="btn wide" style="margin-top:24px" href="#/workspace">返回工作台</a></aside></div></div>
<div v-else class="container page"><div class="card empty"><h1>报告不存在</h1><p>请登录报告所属账号，或返回工作台查看。</p><a class="btn primary" href="#/workspace">查看工作台</a></div></div>`};
