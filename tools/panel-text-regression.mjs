import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {chromium} from 'playwright';

const out='.playtest/boon-ui-repair-03';mkdirSync(out,{recursive:true});
const browser=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']});
try{
  const page=await browser.newPage({viewport:{width:800,height:360},deviceScaleFactor:2.75,hasTouch:true,isMobile:true});
  page.setDefaultTimeout(90000);
  const errors=[];page.on('pageerror',e=>errors.push(e.stack??e.message));
  await page.goto(process.env.SMOKE_URL??'http://localhost:5173/');
  await page.locator('#start-game').click({noWaitAfter:true});
  await page.waitForFunction(()=>window.__game?.scene.isActive('LobbyScene'));
  const reports=[];
  for(const [action,id] of [['settings','settings-panel'],['weapon','weapon-panel'],['gear','gear-panel'],['dye','dye-panel'],['relic','relic-panel']]){
    await page.evaluate(action=>window.__game.scene.getScene('LobbyScene').interact(action),action);
    await page.locator(`#${id}`).evaluate(async panel=>{await Promise.all(panel.getAnimations().map(a=>a.finished));});
    const report=await page.locator(`#${id}`).evaluate(panel=>{
      const r=panel.getBoundingClientRect();
      const visible=e=>e.getBoundingClientRect().width>0&&getComputedStyle(e).visibility!=='hidden';
      return{id:panel.id,box:{x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height},
        body:[...panel.querySelectorAll('p,.setting-label,.setting-value,.gear-desc,.relic-desc,.dye-result-effect,.relic-name')].filter(visible)
          .map(e=>({text:e.textContent,font:parseFloat(getComputedStyle(e).fontSize)})),
        close:[...panel.querySelectorAll('.ui-actions button')].filter(visible).map(e=>{const b=e.getBoundingClientRect();return{x:b.x,y:b.y,right:b.right,bottom:b.bottom,height:b.height};})};
    });
    reports.push(report);writeFileSync(`${out}/panels.json`,JSON.stringify(reports,null,2));
    for(const e of report.body)assert.ok(e.font>=16,`${id}: ${e.text} is ${e.font}px`);
    assert.ok(report.box.height<=288+1,`${id} >80% height`);
    for(const b of report.close)assert.ok(b.y>=0&&b.bottom<=360&&b.x>=0&&b.right<=800&&b.height>=44,`${id} close button clipped`);
    if(action==='settings')await page.screenshot({path:`${out}/settings.png`,scale:'css',timeout:120000});
    if(action==='settings'){
      assert.match(await page.locator('#settings-hint').textContent(),/UI-03/);
      const tab=await page.locator('[data-tab="画面"]').boundingBox();
      const tabs=await page.locator('.ui-tabs').first().boundingBox();
      assert.ok(tab.x>=tabs.x,'first settings tab must not be clipped by centered overflowing row');
    }
  }
  assert.deepEqual(errors,[]);console.log({panels:reports.map(r=>({id:r.id,bodyCount:r.body.length,height:r.box.height})),errors});
}finally{await browser.close();}
