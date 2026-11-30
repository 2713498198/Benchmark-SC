import {computed,onMounted,onUnmounted,ref} from '/vendor/vue/vue.esm-browser.prod.js';
import {useApp,SvgIcon} from './shared.js';

export default {
 components:{SvgIcon},
 setup(){
  const app=useApp(),status=ref(null),loading=ref(true),error=ref(''),judgeActionError=ref('');
  let judgeTimer=null;
  const loginTarget=computed(()=>app.state.user?'/offline':'/login?redirect='+encodeURIComponent('/offline'));
  const bytes=value=>{
   const number=Number(value);
   if(!Number.isFinite(number)||number<=0)return '--';
   if(number>=1024*1024*1024)return `${(number/1024/1024/1024).toFixed(1)} GB`;
   if(number>=1024*1024)return `${(number/1024/1024).toFixed(1)} MB`;
   return `${Math.ceil(number/1024)} KB`;
  };
  async function refresh(quiet=false){
   if(!quiet)loading.value=true;error.value='';
   try{status.value=await app.api('/api/offline/status');}
   catch(err){error.value=err.message||'无法读取本机环境状态';}
   finally{if(!quiet)loading.value=false;}
  }
  async function copy(value){
   try{await navigator.clipboard.writeText(value);app.toast('命令已复制');}
   catch{app.toast('浏览器未授权剪贴板，请手动复制');}
  }
  function pollJudgeBuild(){
   clearInterval(judgeTimer);
   judgeTimer=setInterval(async()=>{
    await refresh(true);
    const build=status.value?.judgePackage?.build;
    if(!build?.active){
     clearInterval(judgeTimer);judgeTimer=null;
     if(build?.status==='completed')app.toast('Judge 镜像包已生成，可以下载');
    }
   },2400);
  }
  async function buildJudge(){
   judgeActionError.value='';
   if(!app.state.user){app.navigate('/login?redirect=%2Fdownload');return;}
   try{
    await app.api('/api/offline/package/judge/build',{method:'POST'});
    await refresh(true);
    pollJudgeBuild();
   }catch(err){judgeActionError.value=err.message;}
  }
  const buildCommand='.\\cryptobench-runner.cmd offline --tasks .\\tasks.json --public-root .\\public --agent-config .\\agent.json --judge-image cryptobench-offline-judge:4.2.0 --scope sample --limit 8';
  const judgeLoadCommand=computed(()=>`docker load -i .\\${status.value?.judgePackage?.filename||'cryptobench-offline-judge-4.2.0.tar'}`);
  onMounted(refresh);
  onUnmounted(()=>clearInterval(judgeTimer));
  return {app,status,loading,error,judgeActionError,refresh,buildJudge,loginTarget,bytes,copy,buildCommand,judgeLoadCommand};
 },
 template:`
<div class="container page download-page">
 <header class="offline-page-heading">
  <div>
   <div class="local-boundary"><SvgIcon name="lock" :size="15"/>本地运行 · 本地评分 · 不上传结果</div>
   <h1>把测评环境带到你的电脑</h1>
   <p>下载 Runner、题库和 Docker 配置，在同一个固定沙箱中比较 Codex、Claude Code、DeepSeek Harness 或你自己的 Agent。</p>
  </div>
  <a class="btn primary large" :href="'#'+loginTarget"><SvgIcon name="terminal" :size="18"/>{{app.state.user?'打开离线测评':'登录后开始测评'}}</a>
 </header>

 <section class="download-workbench">
  <div class="download-primary">
   <div class="download-primary-head">
    <div class="download-mark"><SvgIcon name="cube" :size="26"/></div>
    <div><h2>CryptoBench Offline</h2><p>Windows x64 · CryptoBench-SC V4.2 · Docker 沙箱</p></div>
    <span class="badge" :class="status?.available?'success':'warning'">{{status?.available?'环境已就绪':'等待本机配置'}}</span>
   </div>
   <div v-if="loading" class="download-loading" role="status">正在检查本机 Runner、Docker 与题库…</div>
   <div v-else-if="error" class="callout" role="alert"><SvgIcon name="info" :size="18"/><span>{{error}}<button class="text-link" @click="refresh">重新检查</button></span></div>
   <div v-else class="download-health" aria-label="本机环境状态">
    <div><span class="health-dot" :class="{ok:status.runner?.available}"></span><strong>Runner</strong><small>{{status.runner?.available?'可启动':'未找到 Node 或 Runner'}}</small></div>
    <div><span class="health-dot" :class="{ok:status.docker?.available}"></span><strong>Docker</strong><small>{{status.docker?.available?'Engine '+status.docker.version:'未连接 Docker Engine'}}</small></div>
    <div><span class="health-dot" :class="{ok:status.suite?.available}"></span><strong>题库</strong><small>{{status.suite?.tasks||0}} 道任务 · v{{status.suite?.version||'4.2.0'}}</small></div>
    <div><span class="health-dot" :class="{ok:status.images?.judgeAvailable}"></span><strong>Judge</strong><small>{{status.images?.judgeAvailable?'本地镜像已导入':status.judgePackage?.ready?'镜像包可下载':'需要生成或导入镜像'}}</small></div>
   </div>
   <div class="download-actions">
    <a class="btn primary" :href="'#'+loginTarget"><SvgIcon name="terminal" :size="17"/>{{app.state.user?'直接开始本机测评':'登录并开始测评'}}</a>
    <a class="btn" :href="app.state.user?'/api/runners/download':'#/login?redirect=%2Fdownload'" download><SvgIcon name="download" :size="17"/>下载 Runner</a>
    <button class="btn secondary" @click="refresh"><SvgIcon name="refresh" :size="17"/>重新检查</button>
   </div>
   <div v-if="!status.images?.judgeAvailable" class="judge-package-box">
    <div class="judge-package-copy">
     <div class="row"><span class="badge warning">评分必需</span><strong>本地 Judge 镜像</strong></div>
     <p>{{status.judgePackage?.buildMessage}}</p>
    </div>
    <div class="judge-package-action">
     <template v-if="status.judgePackage?.ready">
      <a v-if="app.state.user" class="btn primary" :href="status.judgePackage.downloadPath" download><SvgIcon name="download" :size="17"/>下载 Judge 镜像</a>
      <a v-else class="btn primary" href="#/login?redirect=%2Fdownload">登录后下载</a>
     </template>
     <button v-else-if="status.judgePackage?.buildable&&!status.judgePackage?.build?.active&&app.state.user" class="btn primary" @click="buildJudge"><SvgIcon name="cube" :size="17"/>生成 Judge 镜像包</button>
     <a v-else-if="status.judgePackage?.buildable&&!status.judgePackage?.build?.active" class="btn primary" href="#/login?redirect=%2Fdownload">登录后生成</a>
     <span v-else-if="status.judgePackage?.build?.active" class="judge-build-state"><span class="run-state running"></span>{{status.judgePackage.build.message}}</span>
     <a v-else-if="!app.state.user" class="btn" href="#/login?redirect=%2Fdownload">登录后检查</a>
    </div>
    <p v-if="judgeActionError" class="error-text" role="alert">{{judgeActionError}}</p>
    <div v-if="status.judgePackage?.ready" class="judge-load-command">
     <span>下载后在本机导入</span>
     <div class="copy-line"><code>{{judgeLoadCommand}}</code><button type="button" @click="copy(judgeLoadCommand)" aria-label="复制 Judge 镜像导入命令"><SvgIcon name="copy" :size="16"/></button></div>
     <small>大小 {{bytes(status.judgePackage.bytes)}} · SHA-256 <span class="mono">{{status.judgePackage.sha256}}</span></small>
    </div>
    <details v-if="status.judgePackage?.build&&status.judgePackage.build.status!=='idle'" class="judge-build-log">
     <summary>{{status.judgePackage.build.active?'查看构建日志':'构建日志 · '+status.judgePackage.build.status}}</summary>
     <pre>{{status.judgePackage.build.logs||'正在准备构建…'}}</pre>
    </details>
   </div>
  </div>

  <aside class="download-package">
   <h2>完整离线包</h2>
   <template v-if="status?.offlinePackage?.available">
    <p>题库、附件、Runner 和判题材料已打包为同一版本。</p>
    <a class="btn primary wide" :href="status.offlinePackage.downloadPath" download><SvgIcon name="download" :size="17"/>下载 {{status.offlinePackage.filename}}</a>
    <dl class="download-facts"><div><dt>大小</dt><dd>{{bytes(status.offlinePackage.bytes)}}</dd></div><div><dt>SHA-256</dt><dd class="mono">{{status.offlinePackage.sha256}}</dd></div></dl>
   </template>
   <template v-else>
    <p>当前网站尚未生成完整 ZIP。你仍可直接使用已下载在本机的题库、Runner 与 Docker 镜像运行。</p>
    <a class="btn wide" :href="app.state.user?'#/offline':'#/login?redirect=%2Foffline'">{{app.state.user?'打开本机运行台':'登录后使用现有环境'}}</a>
    <p class="inline-note">维护者可在源码目录生成包：<code>python scripts/build-offline-package.py --suite private/v4-suite</code></p>
   </template>
  </aside>
 </section>

 <section class="download-checklist">
  <div class="download-checklist-copy">
   <h2>推荐安装顺序</h2>
   <p>完成前两步即可打开本机运行台。Judge 镜像缺失时，页面会阻止开始测评，避免输出不可信分数。</p>
  </div>
  <ol class="download-steps">
   <li><div><h3>安装 Docker Desktop</h3><p>切换到 Linux containers。Docker Engine 必须处于运行状态。</p></div><a class="text-link" href="https://www.docker.com/products/docker-desktop/" target="_blank" rel="noopener noreferrer">官方下载 <SvgIcon name="arrow" :size="15"/></a></li>
   <li><div><h3>下载并解压 Runner</h3><p>便携包包含 Node.js。解压后保留整个目录，不要只复制其中的命令文件。</p></div><a class="text-link" :href="app.state.user?'/api/runners/download':'#/login?redirect=%2Fdownload'" download>Windows ZIP <SvgIcon name="download" :size="15"/></a></li>
   <li><div><h3>带入题库与 Judge 镜像</h3><p>联网机器构建镜像并 <code>docker save</code>，离线机器使用 <code>docker load</code> 导入。</p></div><a class="text-link" href="#/readme?file=downloads%2Foffline%2FREADME.md">查看配置文档 <SvgIcon name="arrow" :size="15"/></a></li>
   <li><div><h3>打开离线测评</h3><p>在页面检查环境、填写 Agent 镜像配置，然后运行真实的 Docker 测评。</p></div><a class="text-link" :href="'#'+loginTarget">进入运行台 <SvgIcon name="arrow" :size="15"/></a></li>
  </ol>
 </section>

 <section class="download-resources">
  <div><h2>单独下载</h2><p>更新某个版本，或交给另一台机器手工配置。</p></div>
  <div class="download-resource-list">
   <a :href="app.state.user?'/api/runners/download':'#/login?redirect=%2Fdownload'" download><SvgIcon name="download" :size="18"/><span><strong>Runner 便携包</strong><small>Windows x64 · 已包含 Node</small></span></a>
   <a href="data/cryptobench-sc-v4/4.2.0/public-tasks.zip" download><SvgIcon name="layers" :size="18"/><span><strong>公开题库</strong><small>CryptoBench-SC V4.2 · 170 道题</small></span></a>
   <a href="downloads/offline/offline-agent-base.Dockerfile" download><SvgIcon name="cube" :size="18"/><span><strong>标准 Agent 基础镜像</strong><small>固定语言、求解器与资源边界</small></span></a>
   <a href="downloads/offline/offline-claude-code.Dockerfile" download><SvgIcon name="terminal" :size="18"/><span><strong>Claude Code 镜像模板</strong><small>固定 CLI 版本 · 云端模型需明确联网</small></span></a>
   <a href="downloads/offline/offline-deepseek-harness.json" download><SvgIcon name="terminal" :size="18"/><span><strong>DeepSeek Harness 配置</strong><small>替换镜像与非交互命令后接入</small></span></a>
   <a href="downloads/offline/offline-judge.Dockerfile" download><SvgIcon name="shield" :size="18"/><span><strong>Judge Dockerfile</strong><small>用于构建本地评分镜像</small></span></a>
   <a v-if="status?.judgePackage?.ready&&app.state.user" :href="status.judgePackage.downloadPath" download><SvgIcon name="download" :size="18"/><span><strong>Judge 镜像包</strong><small>{{status.judgePackage.filename}} · {{bytes(status.judgePackage.bytes)}}</small></span></a>
  </div>
 </section>

 <section class="download-command">
  <div><h2>也可以使用命令行</h2><p>页面运行与命令使用同一个 Runner 入口和同一份本地结果。</p></div>
  <div class="copy-line"><code>{{buildCommand}}</code><button type="button" @click="copy(buildCommand)" aria-label="复制离线运行命令"><SvgIcon name="copy" :size="16"/></button></div>
 </section>
</div>`
};
