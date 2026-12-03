import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';

const base=(process.env.TEST_URL||'http://127.0.0.1:4173').replace(/\/$/,'');
const installed='C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH||existsSync(installed)?{executablePath:process.env.CHROME_PATH||installed}:{})});
const page=await browser.newPage({viewport:{width:1440,height:1000},locale:'zh-CN'});
const errors=[];
page.on('pageerror',error=>errors.push(error.message));

async function go(route){
  await page.goto(base+'/#'+route,{waitUntil:'networkidle'});
  await page.waitForFunction(expected=>document.querySelector('#main')?.dataset.route===expected,route);
  await page.locator('#main h1').first().waitFor();
  await page.waitForTimeout(350);
}

async function inspect(name){
  const result=await page.evaluate(name=>{
    const visible=element=>{
      const rect=element.getBoundingClientRect();
      const style=getComputedStyle(element);
      return rect.width>0&&rect.height>0&&style.visibility!=='hidden'&&style.display!=='none';
    };
    const controls=[...document.querySelectorAll('button,a[href],input,select,textarea,summary')].filter(visible);
    const unnamed=controls.filter(element=>{
      if(element.matches('a[href]'))return !(element.innerText||element.getAttribute('aria-label')||element.getAttribute('title')).trim();
      if(element.matches('input,select,textarea')){
        const id=element.id;
        return !((id&&document.querySelector(`label[for="${CSS.escape(id)}"]`))||element.getAttribute('aria-label')||element.getAttribute('aria-labelledby')||element.closest('label'));
      }
      return !(element.innerText||element.getAttribute('aria-label')||element.getAttribute('title')).trim();
    }).map(element=>element.outerHTML.slice(0,160));
    const smallTargets=controls.filter(element=>{
      const rect=element.getBoundingClientRect();
      return rect.width<24||rect.height<24;
    }).map(element=>({
      text:(element.innerText||element.getAttribute('aria-label')||element.tagName).trim().slice(0,60),
      width:Math.round(element.getBoundingClientRect().width),
      height:Math.round(element.getBoundingClientRect().height),
    }));
    const parse=value=>(value.match(/[\d.]+/g)||[]).map(Number);
    const blend=(foreground,background)=>{
      const alpha=foreground[3]??1;
      return foreground.slice(0,3).map((channel,index)=>channel*alpha+background[index]*(1-alpha));
    };
    const luminance=color=>color.slice(0,3).map(channel=>{
      const value=channel/255;
      return value<=.04045?value/12.92:((value+.055)/1.055)**2.4;
    }).reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0);
    const contrastFailures=[];
    const textNodes=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    while(textNodes.nextNode()){
      const node=textNodes.currentNode,element=node.parentElement;
      if(!node.textContent.trim()||!element?.getClientRects().length||element.closest('svg,script,style,[disabled]'))continue;
      const style=getComputedStyle(element);
      if(style.visibility!=='visible')continue;
      const ancestors=[];
      for(let current=element;current;current=current.parentElement)ancestors.unshift(current);
      if(ancestors.some(item=>Number(getComputedStyle(item).opacity)<1))continue;
      let background=[255,255,255];
      for(const ancestor of ancestors)background=blend(parse(getComputedStyle(ancestor).backgroundColor),background);
      const foreground=blend(parse(style.color),background);
      const lighter=Math.max(luminance(foreground),luminance(background));
      const darker=Math.min(luminance(foreground),luminance(background));
      const ratio=(lighter+.05)/(darker+.05);
      const large=parseFloat(style.fontSize)>=24||(parseFloat(style.fontSize)>=18.66&&Number(style.fontWeight)>=700);
      if(ratio<(large?3:4.5))contrastFailures.push({
        text:node.textContent.trim().slice(0,60),
        ratio:Number(ratio.toFixed(2)),
        className:String(element.className||''),
        color:style.color,
        background,
      });
    }
    const overflow=document.documentElement.scrollWidth-innerWidth;
    return {name,overflow,unnamed,smallTargets,contrastFailures};
  },name);
  assert.equal(result.overflow,0,`${name}: horizontal overflow`);
  assert.deepEqual(result.unnamed,[],`${name}: unnamed controls`);
  assert.deepEqual(result.smallTargets,[],`${name}: targets below 24px: ${JSON.stringify(result.smallTargets)}`);
  assert.deepEqual(result.contrastFailures,[],`${name}: contrast failures: ${JSON.stringify(result.contrastFailures)}`);
  return result;
}

try{
  await go('/tools');
  await inspect('tools desktop');
  await page.screenshot({path:'target/accessibility-tools.png',fullPage:true,animations:'disabled'});

  const suffix=randomUUID().slice(0,8);
  await go('/register');
  await page.locator('[name="name"]').fill('Accessibility Fixture');
  await page.locator('[name="email"]').fill(`a11y-${suffix}@example.com`);
  await page.locator('[name="password"]').fill('accessibility-password');
  await page.locator('#auth-form [type="submit"]').click();
  await page.waitForURL(/#\/workspace$/);

  await go('/evaluate?new=1');
  await page.locator('[data-execution-source="local"]').waitFor();
  assert.equal(await page.locator('[data-execution-source="docker"]').count(),0,'public deployment must not advertise server Docker');
  await inspect('evaluate desktop');

  await go('/runner');
  await page.locator('#runner-adapter').selectOption('docker');
  assert.equal(await page.locator('#runner-docker-image').isVisible(),true);
  assert.equal(await page.getByRole('button',{name:'生成配对码'}).isDisabled(),true,'Docker mode requires an image');
  await inspect('runner desktop');

  await go('/arena');
  assert.equal(await page.locator('[data-duel="scope"]').inputValue(),'sample');
  await inspect('arena desktop');

  await page.setViewportSize({width:390,height:844});
  await go('/tools');
  await inspect('tools mobile');
  await go('/evaluate?new=1');
  await inspect('evaluate mobile');
  assert.deepEqual(errors,[]);
  console.log('accessibility and capability browser checks passed');
} finally {
  await browser.close();
}
