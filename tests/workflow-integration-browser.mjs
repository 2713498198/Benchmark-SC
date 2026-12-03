import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright';

assert.equal(process.env.TEST_ISOLATED,'1','Start a separate test database, then set TEST_ISOLATED=1');
assert.ok(process.env.TEST_URL,'TEST_URL is required');
const base=process.env.TEST_URL.replace(/\/$/,'');

const installed='C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser=await chromium.launch({headless:true,...(
  process.env.CHROME_PATH||existsSync(installed)?{executablePath:process.env.CHROME_PATH||installed}:{}
)});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
const suffix=randomUUID().slice(0,8);
const account={name:'集成测试用户',email:`workflow-${suffix}@example.com`,password:'workflow-test-password'};

async function go(route){
  await page.goto(base+'/#'+route,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(expected=>document.querySelector('#main')?.dataset.route===expected,route);
  await page.locator('#main h1').first().waitFor();
}

try{
  await go('/register');
  await page.locator('[name="name"]').fill(account.name);
  await page.locator('[name="email"]').fill(account.email);
  await page.locator('[name="password"]').fill(account.password);
  await page.locator('#auth-form [type="submit"]').click();
  await page.waitForURL(/#\/workspace$/);
  await page.locator('[data-logout]').waitFor();
  assert.match(await page.locator('#main h1').innerText(),new RegExp(account.name));

  await page.reload();
  await page.locator('[data-logout]').waitFor();
  assert.equal(await page.locator('.nav-end a').innerText(),'工作台');

  await go('/tools');
  assert.equal(await page.locator('[data-run-mode="evaluate"]').getAttribute('href'),'#/evaluate?new=1');
  assert.equal(await page.locator('[data-run-mode="offline"]').getAttribute('href'),'#/offline');
  assert.equal(await page.locator('[data-run-mode="runner-manage"]').getAttribute('href'),'#/runner');
  assert.match(await page.locator('[data-run-mode="offline"]').innerText(),/独立 CLI/);
  assert.equal(await page.locator('.nav a[href="#/offline"]').count(),0);
  assert.equal(await page.locator('.nav a[href="#/runner"]').count(),0);
  assert.deepEqual(await page.locator('.execution-preview strong').allTextContents(),['Agent HTTP 服务','本地 Runner']);
  assert.equal(await page.locator('.development-step').count(),4);
  assert.deepEqual(await page.locator('.development-step').evaluateAll(links=>links.map(link=>link.getAttribute('href'))),[
    '#/docs?tab=agent','#/datasets','#/docs?tab=report','#/docs?tab=report',
  ]);

  await go('/evaluate?new=1');
  assert.equal(await page.locator('[data-execution-source-fix="runner"]').getAttribute('href'),'#/runner');
  assert.equal(await page.locator('[data-execution-source="docker"]').count(),0,'disabled server Docker is not advertised');
  const evaluationGuide=page.getByRole('link',{name:'查看开始测评使用教程'});
  await evaluationGuide.waitFor();
  assert.equal(await evaluationGuide.getAttribute('href'),'#/readme?file=downloads%2Fevaluate%2FQUICKSTART.md');
  await evaluationGuide.click();
  await page.getByRole('heading',{name:'开始测评使用教程'}).waitFor();
  assert.match(await page.locator('.readme-document').innerText(),/选择执行来源并检查连接/);

  await go('/runner');
  assert.match(await page.locator('#main h1').innerText(),/本地 Runner 管理/);
  assert.equal(await page.getByRole('link',{name:'开始测评',exact:true}).count(),0);
  const runnerGuide=page.getByRole('link',{name:'查看本地 Runner 使用教程'});
  await runnerGuide.waitFor();
  assert.equal(await runnerGuide.getAttribute('href'),'#/readme?file=downloads%2Frunner%2FQUICKSTART.md');
  assert.equal(await page.locator('.runner-readme-link').count(),0);
  await runnerGuide.click();
  await page.getByRole('heading',{name:'本地 Runner 使用教程'}).waitFor();
  assert.match(await page.locator('.readme-document').innerText(),/生成配对码并启动 Runner/);
  await go('/runner');
  await page.getByRole('link',{name:/下载 Runner ZIP/}).waitFor();
  assert.equal(await page.locator('[data-runner-evaluate]').count(),0,'Offline Runner has no evaluation action');
  await page.locator('#runner-adapter').selectOption('command');
  assert.equal(await page.locator('#runner-config-preset option').count(),5);
  await page.locator('#runner-config-preset').selectOption('generic');
  assert.equal(await page.locator('#runner-agent-config').inputValue(),'.\\examples\\generic-cli-agent.json');
  await page.getByText('查看自定义配置格式').click();
  await page.locator('code').filter({hasText:'"adapter": "command"'}).waitFor();
  await page.getByRole('button',{name:'生成配对码'}).click();
  await page.locator('code').filter({hasText:'.\\cryptobench-runner.cmd pair'}).waitFor();
  await page.locator('#runner-adapter').selectOption('docker');
  await page.locator('#runner-docker-image').fill('fixture-agent:local');
  assert.match(await page.locator('code').filter({hasText:'.\\cryptobench-runner.cmd pair'}).innerText(),/--docker-image fixture-agent:local/);
  await go('/arena');
  assert.equal(await page.locator('[data-duel="scope"]').inputValue(),'sample');
  assert.deepEqual(await page.locator('[data-duel="scope"] option').evaluateAll(options=>options.map(option=>option.value)),['sample','full']);

  await go('/workspace');
  await page.locator('[data-logout]').click();
  await page.waitForURL(/#\/$/);
  await go('/login');
  assert.equal(await page.locator('[name="token"]').count(),0,'legacy token reset form is removed');
  assert.equal(await page.getByRole('link',{name:'管理员邀请',exact:true}).count(),0);
  await page.locator('[name="email"]').fill(account.email);
  await page.locator('[name="password"]').fill(account.password);
  await page.locator('#auth-form [type="submit"]').click();
  await page.waitForURL(/#\/workspace$/);
  await page.locator('[data-logout]').waitFor();

  await go('/admin');
  assert.equal(await page.locator('#main h1').innerText(),'无权限访问');
  await go('/forgot-password');
  await page.locator('[data-password-recovery]').waitFor();
  await page.locator('#recovery-email').waitFor();
  assert.equal(await page.locator('#recovery-email').count(),1);
  assert.equal(await page.locator('#recovery-code').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS isolated email/password registration, session persistence, logout/login, forgotten-password entry and removed account administration UI.');
}catch(error){
  await page.screenshot({path:'target/workflow-integration-failure.png',fullPage:true}).catch(()=>{});
  throw error;
}finally{
  await browser.close();
}
