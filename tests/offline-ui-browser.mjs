import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright';

const base=process.env.TEST_URL||'http://127.0.0.1:4173';
const output=resolve('output/offline-ui');
await mkdir(output,{recursive:true});

const blockedStatus={
 enabled:true,available:false,localOnly:true,offlineCommand:'cryptobench-runner.cmd offline',
 runner:{available:true,version:'1.1.0',message:'ready'},
 docker:{available:false,version:'',message:'Docker 不可用：未安装 Docker Engine'},
 suite:{available:true,datasetId:'cryptobench-sc-v4',version:'4.2.0',tasks:170},
 images:{judge:'cryptobench-offline-judge:4.2.0',judgeAvailable:false,runtime:'cryptobench-agent-runtime:4.2.0',runtimeAvailable:false,installed:[]},
 storage:{available:true,directory:'var/offline-results/test'},
 offlinePackage:{available:false,filename:'',bytes:0,sha256:'',downloadPath:null},
 judgePackage:{ready:false,filename:'cryptobench-offline-judge-4.2.0.tar',bytes:0,sha256:'',downloadPath:null,buildable:false,buildMessage:'Docker 不可用：未安装 Docker Engine',build:{active:false,status:'idle',message:'',logs:''}},
 recentRuns:[]
};

const completedRun={
 runId:'ui-20261129-000000-demo0001',status:'completed',startedAt:'2026-11-29T06:00:00Z',
 finishedAt:'2026-11-29T06:02:00Z',scope:'sample',limit:8,seed:42,budget:'standard',
 judgeImage:'cryptobench-offline-judge:4.2.0',agentName:'My Docker Agent',allowNetwork:false,
 outputDirectory:'var/offline-results/test',elapsedSeconds:120,completedTasks:8,totalTasks:8,
 currentTask:'正在整理本地报告',progress:{completed:8,total:8,percent:100},
 logs:'任务开始：001 任务完成：001 passed\n离线测评完成：8/8 · 100.0%',
 reportReady:true,jsonReportPath:'/api/offline/runs/demo/report.json',
 markdownReportPath:'/api/offline/runs/demo/report.md',
 report:{
  total:8,passed:8,failed:0,score:1,network:'none',
  evaluatorVersion:'cryptobench-sc-v4-evaluator-1.1.0',dockerVersion:'27.0.0',
  agent:{name:'My Docker Agent',model:'my-docker-agent',image:'cryptobench-agent-codex:4.2.0',imageId:'sha256:demo',runtimeVersion:'4.2.0'},
  results:[
   {taskId:'001_CBSC-V2-NL-A01',status:'passed',passed:true,score:1},
   {taskId:'002_CBSC-V2-NL-A02',status:'passed',passed:true,score:1}
  ]
 }
};
const runningRun={
 ...completedRun,runId:'ui-20261129-000000-demo0002',status:'running',reportReady:false,
 finishedAt:null,elapsedSeconds:1,completedTasks:0,currentTask:'正在启动 Docker Agent',
 progress:{completed:0,total:8,percent:0},
 logs:'CryptoBench 离线测评：cryptobench-sc-v4 v4.2.0\nAgent：My Docker Agent'
};

const user={id:'offline-test-user',name:'Offline Test',email:'offline@example.com',role:'researcher',createdAt:'2026-11-29T00:00:00Z'};
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
try{
 const mobile=await browser.newPage({viewport:{width:390,height:844}});
 await mobile.route('**/api/offline/status',route=>route.fulfill({json:blockedStatus}));
 await mobile.route('**/api/bootstrap',route=>route.fulfill({json:{user,reports:[],connections:[],customDatasets:[],publicReports:[]}}));
 await mobile.goto(base+'/#/download',{waitUntil:'networkidle'});
 assert.equal(await mobile.getByRole('heading',{name:'把测评环境带到你的电脑'}).count(),1);
 assert.equal(await mobile.getByText('完整离线包',{exact:true}).count(),1);
 assert.equal(await mobile.getByRole('link',{name:'下载 Runner',exact:true}).count(),0);
 assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await mobile.screenshot({path:resolve(output,'download-mobile.png'),fullPage:true,animations:'disabled'});
 await mobile.goto(base+'/#/offline',{waitUntil:'networkidle'});
 await mobile.getByRole('link',{name:'查看离线测评使用教程'}).waitFor();
 assert.match(await mobile.locator('.offline-entry-note').innerText(),/独立离线包/);
 assert.match(await mobile.locator('.offline-entry-note').innerText(),/当前网页运行台/);
 assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await mobile.screenshot({path:resolve(output,'offline-mobile.png'),fullPage:true,animations:'disabled'});
 await mobile.getByRole('link',{name:'查看离线测评使用教程'}).click();
 await mobile.getByRole('heading',{name:'离线测评使用教程'}).waitFor();
 assert.match(await mobile.locator('.readme-document').innerText(),/开始前：选择使用入口/);
 assert.match(await mobile.locator('.readme-document').innerText(),/在运行台开始测评/);

 const download=await browser.newPage({viewport:{width:1440,height:1000}});
 await download.route('**/api/bootstrap',route=>route.fulfill({json:{user,reports:[],connections:[],customDatasets:[],publicReports:[]}}));
 await download.route('**/api/offline/status',route=>route.fulfill({json:{
  ...blockedStatus,judgePackage:{
   ready:true,filename:'cryptobench-offline-judge-4.2.0.tar',bytes:52428800,
   sha256:'a'.repeat(64),downloadPath:'/api/offline/package/judge',buildable:true,
   buildMessage:'Judge 镜像包已生成，可以直接下载',
   build:{active:false,status:'completed',message:'Judge 镜像包已生成',logs:'Build complete'}
  }
 }}));
 await download.goto(base+'/#/download',{waitUntil:'networkidle'});
 assert.equal(await download.getByRole('link',{name:'下载 Judge 镜像'}).count(),1);
 assert.equal(await download.getByRole('link',{name:'下载 Judge 镜像'}).getAttribute('href'),'/api/offline/package/judge');
 assert.match(await download.locator('.judge-load-command').innerText(),/docker load -i/);
 await download.screenshot({path:resolve(output,'download-judge-ready.png'),fullPage:true,animations:'disabled'});

 const buildPage=await browser.newPage({viewport:{width:1440,height:1000}});
 let judgeStarted=false;
 const buildIdle={active:false,status:'idle',message:'',logs:''};
 const buildActive={active:true,status:'building',message:'正在构建 Judge 镜像',logs:'$ docker build\n[1/4] loading suite'};
 await buildPage.route('**/api/bootstrap',route=>route.fulfill({json:{user,reports:[],connections:[],customDatasets:[],publicReports:[]}}));
 await buildPage.route('**/api/auth/csrf',route=>route.fulfill({json:{token:'token',headerName:'X-XSRF-TOKEN'}}));
 await buildPage.route('**/api/offline/status',route=>route.fulfill({json:{...blockedStatus,docker:{available:true,version:'29.9.2',message:'ready'},judgePackage:{ready:false,filename:'cryptobench-offline-judge-4.2.0.tar',bytes:0,sha256:'',downloadPath:null,buildable:true,buildMessage:'可以通过本站生成固定版本的 Judge 镜像包',build:judgeStarted?buildActive:buildIdle}}}));
 await buildPage.route('**/api/offline/package/judge/build',route=>{judgeStarted=true;return route.fulfill({status:202,json:buildActive});});
 await buildPage.goto(base+'/#/download',{waitUntil:'networkidle'});
 await buildPage.getByRole('button',{name:'生成 Judge 镜像包'}).click();
 await buildPage.getByText('正在构建 Judge 镜像',{exact:true}).waitFor();
 await buildPage.locator('.judge-build-log summary').click();
 assert.match(await buildPage.locator('.judge-build-log pre').innerText(),/docker build/);

 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 const errors=[];
 let started=false;
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/api/bootstrap',route=>route.fulfill({json:{user,reports:[],connections:[],customDatasets:[],publicReports:[]}}));
 await page.route('**/api/auth/csrf',route=>route.fulfill({json:{token:'offline-ui-test-token',headerName:'X-XSRF-TOKEN'}}));
 await page.route('**/api/offline/status',route=>route.fulfill({json:{...blockedStatus,available:true,activeRun:started?runningRun:completedRun,docker:{available:true,version:'27.0.0',message:'ready'},images:{...blockedStatus.images,judgeAvailable:true,runtimeAvailable:true,installed:['cryptobench-offline-judge:4.2.0','cryptobench-agent-runtime:4.2.0','cryptobench-agent-codex:4.2.0']}}}));
 await page.route('**/api/offline/runs',route=>{started=true;return route.fulfill({status:202,json:runningRun});});
 await page.goto(base+'/#/offline',{waitUntil:'networkidle'});
 await page.locator('.offline-report').waitFor();
 assert.equal(await page.getByRole('heading',{name:'离线测评运行台'}).count(),1);
 assert.equal(await page.getByRole('link',{name:'查看离线测评使用教程'}).count(),1);
 assert.equal(await page.getByRole('link',{name:'查看离线测评使用教程'}).getAttribute('href'),
  '#/readme?file=downloads%2Foffline%2FQUICKSTART.md');
 assert.match(await page.locator('.report-score').innerText(),/100\.0%/);
 assert.match(await page.locator('.offline-console pre').innerText(),/离线测评完成/);
 assert.equal(await page.getByRole('button',{name:'开始本地测评'}).isEnabled(),true);
 assert.deepEqual(errors,[]);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.screenshot({path:resolve(output,'offline-report-desktop.png'),fullPage:true,animations:'disabled'});
 await page.getByRole('button',{name:'开始本地测评'}).click();
 await page.getByRole('button',{name:'取消本次测评'}).waitFor();
 assert.match(await page.locator('.offline-current-task').innerText(),/正在启动 Docker Agent/);
} finally {
 await browser.close();
}

console.log('offline UI browser tests passed');
