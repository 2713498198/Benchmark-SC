import {computed,nextTick,onMounted,onUnmounted,ref,watch} from '/vendor/vue/vue.esm-browser.prod.js';
import {useApp,SvgIcon} from './shared.js';
import ModuleGuideCard from './ModuleGuideCard.js';

const starterConfig={
 name:'My Docker Agent',
 model:'my-docker-agent',
 version:'1.0.0',
 adapter:'docker-command',
 image:'cryptobench-agent-codex:4.2.0',
 command:'codex',
 args:['--sandbox','workspace-write','--ask-for-approval','never','exec','--json','--ephemeral','--skip-git-repo-check','-'],
 stdin:'prompt',
 output:'jsonl',
 network:'none',
 cpus:'2',
 memory:'2g',
 pidsLimit:'256',
 timeoutSeconds:300
};

export default {
 components:{SvgIcon,ModuleGuideCard},
 setup(){
  const app=useApp(),loading=ref(true),statusError=ref(''),status=ref(null);
  const starting=ref(false),actionError=ref(''),active=ref(null),selectedResult=ref(null);
  const logPanel=ref(null),configNotice=ref('');
  const form=ref({
   scope:'sample',
   limit:8,
   seed:42,
   budget:'standard',
   judgeImage:'cryptobench-offline-judge:4.2.0',
   agentName:'',
   allowNetwork:false,
   configText:JSON.stringify(starterConfig,null,2)
  });
  let timer=null;
  const parsedConfig=computed(()=>{
   try{return JSON.parse(form.value.configText);}
   catch{return null;}
  });
  const profiles=computed(()=>{
   const config=parsedConfig.value;if(!config)return [];
   const candidates=Array.isArray(config)?config:Array.isArray(config.agents)?config.agents:[config];
   return candidates.filter(item=>item&&typeof item==='object'&&item.image).map(item=>({
    name:item.name||item.model||'Docker Agent',
    model:item.model||'docker-agent',
    image:item.image,
    network:item.network||'none'
   }));
  });
  const selectedProfile=computed(()=>profiles.value.find(item=>item.name===form.value.agentName)||profiles.value[0]||null);
  const selectedImageReady=computed(()=>!!selectedProfile.value
   &&(status.value?.images?.installed||[]).includes(selectedProfile.value.image));
  const judgeImageReady=computed(()=>(status.value?.images?.installed||[]).includes(form.value.judgeImage));
  const configError=computed(()=>{
   if(!parsedConfig.value)return 'Agent 配置不是有效 JSON';
   if(!profiles.value.length)return '至少需要一个包含 image 的 Agent profile';
   return '';
  });
  const bridgeProfile=computed(()=>profiles.value.some(item=>String(item.network).toLowerCase()==='bridge'));
  const running=computed(()=>['running','stopping'].includes(active.value?.status));
  const checks=computed(()=>[
   {key:'docker',label:'Docker Engine',ok:!!status.value?.docker?.available,value:status.value?.docker?.available?'已连接':'未连接',note:status.value?.docker?.message||'需要 Docker Desktop 或 Docker Engine'},
   {key:'runner',label:'离线 Runner',ok:!!status.value?.runner?.available,value:status.value?.runner?.version?'v'+status.value.runner.version:'未找到',note:status.value?.runner?.message||'需要 Node.js 与 Runner 源码'},
   {key:'suite',label:'题库与附件',ok:!!status.value?.suite?.available,value:status.value?.suite?.tasks?`${status.value.suite.tasks} 题`:'不完整',note:`CryptoBench-SC V${status.value?.suite?.version||'4.2.0'}`},
   {key:'hostmount',label:'宿主机路径',ok:status.value?.hostMount?.available!==false,value:status.value?.hostMount?.available===false?'映射失败':'已就绪',note:status.value?.hostMount?.message||'结果目录与 Docker daemon 可见路径一致'},
   {key:'judge',label:'本地 Judge 镜像',ok:!!status.value?.images?.judgeAvailable,value:status.value?.images?.judgeAvailable?'已导入':'未导入',note:status.value?.images?.judge||'cryptobench-offline-judge:4.2.0'}
  ]);
  const blocker=computed(()=>{
   if(!status.value?.enabled)return '当前网站部署未启用本机进程桥接';
   const missing=checks.value.find(item=>!item.ok);
   if(missing)return `${missing.label}未就绪：${missing.note}`;
   if(configError.value)return configError.value;
   if(!judgeImageReady.value)return `Judge 镜像未导入本机：${form.value.judgeImage}`;
   if(!selectedImageReady.value)return `Agent 镜像未导入本机：${selectedProfile.value?.image||'未选择'}`;
   if(bridgeProfile.value&&!form.value.allowNetwork)return 'Agent profile 使用 bridge 网络，需要明确允许本次联网';
   return '';
  });
  const canStart=computed(()=>!starting.value&&!running.value&&!blocker.value);
  const progress=computed(()=>active.value?.progress||{completed:0,total:form.value.scope==='full'?170:form.value.limit,percent:0});
  const logText=computed(()=>active.value?.logs||'等待运行。环境检查与配置完成后，点击“开始本地测评”。');
  const statusLabel=computed(()=>({
   running:'正在运行',
   completed:'已完成',
   failed:'运行失败',
   cancelled:'已取消',
   unknown:'历史记录'
  }[active.value?.status]||'尚未开始'));
  const selectedProfileArgs=computed(()=>selectedProfile.value?.image||'未选择镜像');
  const report=computed(()=>active.value?.report||null);
  const taskRows=computed(()=>report.value?.results||[]);
  function profileLabel(profile){return `${profile.name} · ${profile.model}`;}
  function failureStatus(value){return ['passed','completed'].includes(value);}
  async function refreshStatus(quiet=false){
   if(!quiet)loading.value=true;
   try{
    const next=await app.api('/api/offline/status');
    status.value=next;
    statusError.value='';
    if(next.activeRun){
     active.value=next.activeRun;
    }else if(active.value?.runId){
     const recent=(next.recentRuns||[]).find(item=>item.runId===active.value.runId);
     if(recent)active.value=recent;
    }else if(next.recentRuns?.length){
     active.value=next.recentRuns[0];
    }
   }catch(err){statusError.value=err.message||'无法检查本机环境';}
   finally{if(!quiet)loading.value=false;}
  }
  async function refreshActive(){
   if(!active.value?.runId)return;
   try{active.value=await app.api('/api/offline/runs/'+encodeURIComponent(active.value.runId));}
   catch(err){if(!statusError.value)statusError.value=err.message;}
  }
  async function start(){
   actionError.value='';
   if(!canStart.value){actionError.value=blocker.value||'当前不能开始测评';return;}
   starting.value=true;
   try{
    active.value=await app.api('/api/offline/runs',{method:'POST',body:{
     agentConfig:parsedConfig.value,
     scope:form.value.scope,
     limit:form.value.limit,
     seed:form.value.seed,
     budget:form.value.budget,
     judgeImage:form.value.judgeImage,
     agentName:form.value.agentName,
     allowNetwork:form.value.allowNetwork
    }});
    await nextTick();scrollLogs();
   }catch(err){actionError.value=err.message;}
   finally{starting.value=false;await refreshStatus(true);}
  }
  async function cancel(){
   if(!active.value?.runId)return;
   try{active.value=await app.api('/api/offline/runs/'+encodeURIComponent(active.value.runId)+'/cancel',{method:'POST'});}
   catch(err){actionError.value=err.message;}
  }
  async function openRun(run){
   try{active.value=await app.api('/api/offline/runs/'+encodeURIComponent(run.runId));}
   catch(err){actionError.value=err.message;}
  }
  async function copy(value){
   try{await navigator.clipboard.writeText(value);app.toast('已复制');}
   catch{app.toast('浏览器未授权剪贴板，请手动复制');}
  }
  function chooseProfile(){
   configNotice.value=selectedProfile.value?`将运行 ${selectedProfile.value.name}，镜像 ${selectedProfile.value.image}`:'';
  }
  function scrollLogs(){if(logPanel.value)logPanel.value.scrollTop=logPanel.value.scrollHeight;}
  watch(logText,()=>nextTick(scrollLogs));
  watch(profiles,list=>{
   if(!list.some(item=>item.name===form.value.agentName))form.value.agentName=list[0]?.name||'';
   chooseProfile();
  },{immediate:true});
  onMounted(async()=>{
   await refreshStatus();
   timer=setInterval(async()=>{
    await refreshStatus(true);
    if(running.value)await refreshActive();
   },2200);
  });
  onUnmounted(()=>clearInterval(timer));
  return {app,loading,statusError,status,form,starting,actionError,active,selectedResult,logPanel,configNotice,
   profiles,selectedProfile,selectedImageReady,judgeImageReady,configError,checks,running,blocker,canStart,progress,logText,statusLabel,
   selectedProfileArgs,report,taskRows,profileLabel,failureStatus,refreshStatus,start,cancel,openRun,copy,scrollLogs};
 },
 template:`
<div class="container offline-page">
 <header class="offline-page-heading">
  <div>
   <div class="local-boundary"><SvgIcon name="lock" :size="15"/>所有题目、日志和成绩只写入本机</div>
   <h1>离线测评运行台</h1>
   <p>网页调用本机的 <code>cryptobench-runner.cmd offline</code>。Agent 与 Judge 都在 Docker 中运行，结果由页面直接读取。</p>
  </div>
  <div class="module-header-actions">
   <ModuleGuideCard href="#/readme?file=downloads%2Foffline%2FQUICKSTART.md" title="离线测评使用教程" description="准备环境 · 接入 Agent · 开始测评 · 查看报告"/>
   <div class="module-header-buttons">
    <a class="btn secondary" href="#/download"><SvgIcon name="download" :size="16"/>环境与下载</a>
    <button class="btn" :disabled="loading" @click="refreshStatus()"><SvgIcon name="refresh" :size="16"/>检查环境</button>
   </div>
  </div>
 </header>
 <section class="offline-entry-note">
  <div><strong>独立离线包</strong><span>解压后运行 <code>.\cryptobench-runner.cmd offline</code>，不需要连接 Benchmark 网站。</span></div>
  <div><strong>当前网页运行台</strong><span>需要本机已启动完整网站与离线 Runner；页面只读取本机结果，不上传题目、日志或成绩。</span></div>
 </section>

 <div v-if="statusError" class="callout offline-alert" role="alert"><SvgIcon name="info" :size="18"/><span>{{statusError}}<button class="text-link" @click="refreshStatus()">重试</button></span></div>
 <div v-else-if="loading&&!status" class="offline-skeleton" role="status"><span></span><span></span><span></span></div>

 <template v-else>
  <section class="offline-health-strip" aria-label="本机测评环境">
   <div class="offline-health-intro"><span class="status-pulse" :class="{ready:status?.available}"></span><div><strong>{{status?.available?'本机环境可以运行':'本机环境尚未就绪'}}</strong><small>{{status?.available?'页面将启动真实 Docker 测评':'根据右侧阻断原因完成配置'}}</small></div></div>
   <div v-for="item in checks" :key="item.key" class="offline-health-item" :class="{ready:item.ok}">
    <span class="health-dot" :class="{ok:item.ok}"></span>
    <div><strong>{{item.label}}</strong><small>{{item.value}}</small></div>
   </div>
  </section>

  <div class="offline-workbench">
   <div class="offline-config-column">
    <section class="offline-panel">
     <div class="offline-panel-head"><div><h2>运行配置</h2><p>选择任务范围与 Agent。资源上限由 Runner 固定为 2 CPU、2 GiB、256 PID。</p></div><span class="badge neutral">固定沙箱</span></div>
     <div class="offline-fields">
      <fieldset class="offline-fieldset"><legend>任务范围</legend><div class="offline-choice-row"><button type="button" :class="{active:form.scope==='sample'}" :disabled="running" @click="form.scope='sample'"><strong>快速体验</strong><small>最多 8 题，用于检查接入</small></button><button type="button" :class="{active:form.scope==='full'}" :disabled="running" @click="form.scope='full'"><strong>完整题库</strong><small>{{status?.suite?.tasks||170}} 道任务</small></button></div></fieldset>
      <div class="offline-field-grid">
       <label class="field"><span>任务数</span><input v-model.number="form.limit" type="number" min="1" max="170" :disabled="form.scope==='full'||running"><small>{{form.scope==='full'?'完整题库自动运行全部任务':'建议第一次使用 8 题'}}</small></label>
       <label class="field"><span>随机种子</span><input v-model.number="form.seed" type="number" min="0" step="1" :disabled="running"><small>写入本地运行清单</small></label>
       <label class="field"><span>预算</span><select v-model="form.budget" :disabled="running"><option value="standard">标准预算</option><option value="extended">扩展预算</option></select></label>
       <label class="field"><span>Agent profile</span><select v-model="form.agentName" :disabled="running||!profiles.length" @change="chooseProfile"><option v-for="profile in profiles" :key="profile.name+'@'+profile.model" :value="profile.name">{{profileLabel(profile)}}</option></select><small>{{selectedProfileArgs}}</small></label>
      </div>
      <label class="field"><span>Judge 镜像</span><input v-model="form.judgeImage" :disabled="running" placeholder="cryptobench-offline-judge:4.2.0"><small>必须已在本机 Docker 中导入</small></label>
     </div>
    </section>

    <section class="offline-panel agent-config-panel">
     <details :open="!status?.available">
      <summary><span><strong>Agent Docker 配置</strong><small>任何遵循标准输入输出协议的容器化 Agent 都可以接入</small></span><span class="badge" :class="configError?'danger':'success'">{{configError?'配置无效':'配置可用'}}</span></summary>
      <div class="agent-config-body">
       <p>镜像应继承 <code>cryptobench-agent-runtime:4.2.0</code>。Agent 从 stdin 读取题目，在 stdout 返回 JSON，并将代码和日志写入 <code>/workspace</code>。</p>
       <textarea v-model="form.configText" class="mono" rows="19" spellcheck="false" :disabled="running" aria-label="Agent Docker 配置 JSON"></textarea>
       <p v-if="configError" class="error-text" role="alert">{{configError}}</p>
       <p v-else class="inline-note">{{configNotice}}</p>
       <a class="text-link" href="#/readme?file=downloads%2Foffline%2FREADME.md">查看 Agent 接入协议</a>
      </div>
     </details>
    </section>

    <section class="offline-panel offline-network-choice">
     <label class="offline-check"><input v-model="form.allowNetwork" type="checkbox" :disabled="running"><span><strong>允许本次 Agent 容器联网</strong><small v-if="bridgeProfile">当前 profile 使用 <code>network: bridge</code>。这仍在本机评分，但模型请求会访问外部服务，不属于完整断网运行。</small><small v-else>默认关闭。只有需要连接远端模型时才勾选；这会退出完整的 <code>network: none</code> 模式。</small></span></label>
    </section>
   </div>

   <aside class="offline-monitor">
    <section class="offline-run-card" aria-live="polite">
     <div class="offline-run-head">
      <div><span class="run-state" :class="active?.status"></span><strong>{{statusLabel}}</strong></div>
      <span class="mono run-elapsed">{{active?.elapsedSeconds??0}}s</span>
     </div>
     <div class="offline-progress-track" role="progressbar" :aria-valuenow="progress.percent" aria-valuemin="0" aria-valuemax="100"><span :style="{width:progress.percent+'%'}"></span></div>
     <div class="offline-progress-meta"><span>{{progress.completed}} / {{progress.total}} 任务</span><span>{{progress.percent}}%</span></div>
     <p class="offline-current-task">{{active?.currentTask||(active?'等待 Runner 接收首道任务':'准备启动本地 Docker 测评')}}</p>
     <div v-if="blocker&&!running" class="offline-blocker"><SvgIcon name="info" :size="17"/><span><strong>暂时不能开始</strong>{{blocker}}</span></div>
     <p v-if="actionError" class="error-text" role="alert">{{actionError}}</p>
     <div class="offline-run-actions">
      <button v-if="running" class="btn danger wide" @click="cancel">取消本次测评</button>
      <button v-else class="btn primary wide" :disabled="!canStart" @click="start">{{starting?'正在启动…':'开始本地测评'}}</button>
     </div>
     <div v-if="active" class="offline-run-meta"><span>{{active.scope==='full'?'完整题库':'快速体验'}}</span><span>seed {{active.seed}}</span><span>{{active.budget}}</span><span>{{active.allowNetwork?'bridge':'network none'}}</span></div>
    </section>

    <section class="offline-console">
     <div class="offline-console-head"><div><span class="console-lights" aria-hidden="true"><i></i><i></i><i></i></span><strong>本地 Runner 日志</strong></div><button v-if="active?.logs" class="text-link" @click="copy(active.logs)"><SvgIcon name="copy" :size="14"/>复制</button></div>
     <pre ref="logPanel" tabindex="0" aria-label="本地 Runner 运行日志">{{logText}}</pre>
    </section>
   </aside>
  </div>

  <section v-if="report" class="offline-report" aria-labelledby="offline-report-title">
   <div class="offline-report-head">
    <div><h2 id="offline-report-title">本地测评报告</h2><p>{{active.agentName||report.agent?.name}} · {{report.agent?.image||selectedProfileArgs}}</p></div>
    <div class="row"><a class="btn small" :href="active.jsonReportPath" download>JSON</a><a class="btn small" :href="active.markdownReportPath" target="_blank">Markdown</a></div>
   </div>
   <div class="report-scoreline">
    <div class="report-score"><strong>{{Number(report.score*100||0).toFixed(1)}}%</strong><span>任务通过率</span></div>
    <div><strong>{{report.passed}} / {{report.total}}</strong><span>通过 / 总数</span></div>
    <div><strong>{{report.evaluatorVersion||'未记录'}}</strong><span>评分器版本</span></div>
    <div><strong>{{report.network||'none'}}</strong><span>Agent 网络</span></div>
   </div>
   <div class="table-scroll offline-report-table">
    <table><thead><tr><th>任务</th><th>状态</th><th>分数</th><th>说明</th></tr></thead><tbody><tr v-for="row in taskRows" :key="row.taskId"><td class="mono">{{row.taskId}}</td><td><span class="badge" :class="failureStatus(row.status)?'success':'danger'">{{row.status}}</span></td><td>{{row.score}}</td><td>{{row.reason||'--'}}</td></tr></tbody></table>
   </div>
  </section>

  <section class="offline-history">
   <div class="section-heading"><div><h2>本机历史运行</h2><p>只显示当前账号在本机生成的目录。</p></div><button class="btn small" @click="refreshStatus()"><SvgIcon name="refresh" :size="15"/>刷新</button></div>
   <div v-if="!status?.recentRuns?.length" class="empty"><SvgIcon name="activity" :size="30"/><h3>还没有本地运行</h3><p>完成环境检查后，从右侧启动第一次快速体验。</p></div>
   <div v-else class="offline-history-list">
    <button v-for="run in status.recentRuns" :key="run.runId" type="button" :class="{active:active?.runId===run.runId}" @click="openRun(run)"><span class="run-state" :class="run.status"></span><span><strong>{{run.scope==='full'?'完整题库':'快速体验'}} · {{run.agentName||'Docker Agent'}}</strong><small>{{run.runId}} · seed {{run.seed}} · {{new Date(run.startedAt).toLocaleString()}}</small></span><span class="badge" :class="run.status==='completed'?'success':run.status==='running'?'blue':'neutral'">{{run.status}}</span></button>
   </div>
  </section>
 </template>
</div>`
};
