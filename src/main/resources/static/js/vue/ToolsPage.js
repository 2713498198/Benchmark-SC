import {computed} from '/vendor/vue/vue.esm-browser.prod.js';
import {useApp,SvgIcon} from './shared.js';

const workflow=[
  ['code','Agent 接入','配置 HTTP、Runner 或 Docker Agent。','接入说明','/docs?tab=agent'],
  ['layers','选择测评集','确认固定版本、任务范围与公开附件。','浏览测评集','/datasets'],
  ['shield','结果验证','检查任务结果、验证状态和异常记录。','验证说明','/docs?tab=report'],
  ['file','报告与复现','查看结果并导出报告、配置和证据。','报告格式','/docs?tab=report'],
];

export default {components:{SvgIcon},setup(){
 const app=useApp();
 const dockerSupported=computed(()=>app.state.executionSources.some(source=>source.id==='docker'&&source.supported));
 const sourceSummary=computed(()=>dockerSupported.value?'在线测评按当前本机部署选择 HTTP、Runner 或服务器 Docker。':'在线测评支持 Agent HTTP 和本地 Runner；Docker Agent 通过本地 Runner 运行。');
 return {workflow,dockerSupported,sourceSummary};
},template:`
<div class="container resources-page tools-page">
 <header class="page-header resource-heading">
  <div><h1>测评工具</h1><p>从统一入口开始测评、下载离线环境，或管理本地执行设备。</p></div>
  <a class="btn secondary" href="#/docs">接入文档</a>
 </header>

 <section class="tool-launch" aria-labelledby="tool-launch-title">
  <div class="resource-section-heading"><div><h2 id="tool-launch-title">选择测评方式</h2><p>{{sourceSummary}}</p></div></div>
  <div class="tool-launch-grid">
   <a class="card launch-card launch-primary" data-run-mode="evaluate" href="#/evaluate?new=1">
    <div class="launch-card-head"><span class="tool-icon"><SvgIcon name="terminal" :size="24"/></span><span class="badge neutral">服务端验证</span></div>
    <div class="launch-primary-copy">
     <h3>开始测评</h3>
     <p>选择本次任务的执行来源，再配置 Agent、测评集与预算。</p>
    </div>
    <div class="execution-preview" aria-label="可选执行来源">
     <span><SvgIcon name="terminal" :size="18"/><strong>Agent HTTP 服务</strong><small>直接连接可访问的 Agent</small></span>
     <span><SvgIcon name="server" :size="18"/><strong>本地 Runner</strong><small>选择已配对并在线设备</small></span>
     <span v-if="dockerSupported"><SvgIcon name="cube" :size="18"/><strong>服务器 Docker 沙箱</strong><small>仅本机 sandbox 部署启用</small></span>
    </div>
    <div class="launch-card-footer"><span>执行来源按本次任务选择</span><span class="launch-action">进入开始测评 <SvgIcon name="arrow" :size="16"/></span></div>
   </a>
   <div class="launch-utilities">
    <a class="card launch-card launch-utility" data-run-mode="offline" href="#/offline">
     <div class="launch-card-head"><span class="tool-icon"><SvgIcon name="cube" :size="21"/></span><span class="badge success">本地评分</span></div>
     <div><h3>离线测评</h3><p>独立离线包使用命令行；在本机启动完整网站时，也可打开图形运行台。</p></div>
     <div class="utility-facts"><span>独立 CLI</span><span>可选网页运行台</span><span>本地评分</span></div>
     <span class="launch-action">进入离线测评 <SvgIcon name="arrow" :size="16"/></span>
    </a>
    <a class="card launch-card launch-utility" data-run-mode="runner-manage" href="#/runner">
     <div class="launch-card-head"><span class="tool-icon"><SvgIcon name="server" :size="21"/></span><span class="badge neutral">设备管理</span></div>
     <div><h3>本地 Runner 管理</h3><p>下载 Runner、绑定本机 Agent，并查看设备在线状态。</p></div>
     <div class="utility-facts"><span>下载与配对</span><span>设备状态</span></div>
     <span class="launch-action">管理本地 Runner <SvgIcon name="arrow" :size="16"/></span>
    </a>
   </div>
  </div>
 </section>

 <section class="tool-development" aria-labelledby="tool-development-title">
  <div class="resource-section-heading"><div><h2 id="tool-development-title">开发与验证</h2><p>按任务流程完成接入、选题、验证和结果整理。</p></div></div>
  <div class="development-flow">
   <a v-for="(step,index) in workflow" :key="step[1]" class="development-step" :href="'#'+step[4]">
    <span class="development-index">{{String(index+1).padStart(2,'0')}}</span>
    <span class="development-copy"><strong>{{step[1]}}</strong><small>{{step[2]}}</small></span>
    <span class="development-action">{{step[3]}} <SvgIcon name="arrow" :size="15"/></span>
   </a>
  </div>
  <p class="tool-reference"><SvgIcon name="grid" :size="15"/>相关参考：<a href="#/docs?tab=agent">密码分析工具与求解器约定</a></p>
 </section>
</div>`};
