import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const out = '.playtest/boon-ui-repair-03';
mkdirSync(out, { recursive:true });
const browser = await chromium.launch({ args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport:{width:800,height:360},deviceScaleFactor:2.75,hasTouch:true,isMobile:true });
  page.setDefaultTimeout(90000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.stack??e.message));
  await page.goto(process.env.SMOKE_URL??'http://localhost:5173/');
  await page.locator('#start-game').click({ noWaitAfter:true });
  await page.waitForFunction(()=>window.__game?.scene.isActive('LobbyScene'));
  await page.evaluate(()=>window.__game.scene.getScene('LobbyScene').interact('start'));
  await page.waitForFunction(()=>window.__game.scene.isActive('GameScene'));
  await page.evaluate(async()=>{
    const {getBoonDef}=await import('/src/game/data/upgrades.ts');
    const s=window.__game.scene.getScene('GameScene');
    const choices=['h-dash-detonate','cat-sp-multi','c-pass-heal'].map(id=>getBoonDef(id));
    s.spawnBoonPickup(choices);
    s.collectBoonPickup();
  });
  await page.locator('#upgrade-overlay.show').waitFor();
  const report=await page.evaluate(()=>({
    text:document.querySelector('#upgrade-overlay').textContent,
    title:document.querySelector('#upgrade-title').textContent,
    cardFonts:[...document.querySelectorAll('.card-desc')].map(e=>getComputedStyle(e).fontSize),
    icons:document.querySelectorAll('.card-icon-top svg').length,
    slotIcons:document.querySelectorAll('.card-slot-icon svg').length,
    actualFont:window.__game.scene.getScene('UIScene').attackBtnText.context.font
  }));
  writeFileSync(`${out}/report.json`,JSON.stringify(report,null,2));
  await page.screenshot({ path:`${out}/choices.png`,scale:'css',timeout:120000 });
  assert.doesNotMatch(report.text,/schoolH|schoolCat|schoolC|schoolO|\bdash\b|\bpassive\b|\bspecial\b/,'icon IDs must not be presented as player-facing text');
  assert.ok(report.cardFonts.every(v=>parseFloat(v)>=16),'blessing effect text must be at least16 CSS px');
  assert.equal(report.icons,3);
  assert.equal(report.slotIcons,3);
  const cdp=await page.context().newCDPSession(page);
  const layouts=[];
  for(const dpr of [1,2,3]) for(const [width,height] of [[640,360],[800,360],[960,432],[844,390],[320,568],[360,800],[1280,720],[1920,1080]]){
    await cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpr,mobile:true});
    await page.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h,[width,height]);
    const layout=await page.evaluate(()=>{
      const box=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
      const panel=document.querySelector('#upgrade-panel');
      const visible=[...document.querySelectorAll('.upgrade-card')].filter(e=>getComputedStyle(e).display!=='none');
      return{width:innerWidth,height:innerHeight,dpr:devicePixelRatio,panel:box(panel),
        cards:visible.map(e=>({box:box(e),descSize:parseFloat(getComputedStyle(e.querySelector('.card-desc')).fontSize),
          nameSize:parseFloat(getComputedStyle(e.querySelector('.card-name')).fontSize)})),
        skip:box(document.querySelector('#upgrade-skip')),counter:document.querySelector('[data-boon-counter]').textContent};
    });
    layouts.push(layout);
    writeFileSync(`${out}/layouts.json`,JSON.stringify(layouts,null,2));
    assert.ok(layout.panel.height<=height*.8+1,'content panel <=80% height');
    assert.ok(layout.panel.width<= (width<=1000?520:720)+1);
    assert.equal(layout.cards.length,width<=1000?1:3);
    for(const card of layout.cards){assert.ok(card.descSize>=16);assert.ok(card.nameSize>=20);}
    assert.ok(layout.skip.x>=0&&layout.skip.right<=width&&layout.skip.y>=0&&layout.skip.bottom<=height);
    assert.ok(layout.skip.height>=44);
  }
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:800,height:360,deviceScaleFactor:2.75,mobile:true});
  await page.waitForFunction(()=>innerWidth===800);
  const clipping=await page.evaluate(()=>{
    const view=document.querySelector('#upgrade-cards').getBoundingClientRect();
    const desc=document.querySelector('.upgrade-card[data-active="true"] .card-desc').getBoundingClientRect();
    return{view:{top:view.top,bottom:view.bottom},desc:{top:desc.top,bottom:desc.bottom}};
  });
  assert.ok(clipping.desc.top>=clipping.view.top&&clipping.desc.bottom<=clipping.view.bottom,'normal blessing effect should be fully visible at800x360');
  const count=await page.evaluate(async()=>(await import('/src/game/state/GameState.ts')).gameState.equippedBoons.length);
  await page.getByRole('button',{name:'查看第3项祝福'}).click();
  assert.equal(await page.locator('[data-boon-counter]').textContent(),'3/3');
  assert.equal(await page.evaluate(async()=>(await import('/src/game/state/GameState.ts')).gameState.equippedBoons.length),count,'preview does not consume/apply boon');
  await page.screenshot({path:`${out}/choices-after.png`,scale:'css',timeout:120000});
  await page.locator('#boon-confirm').click();
  const selected=await page.evaluate(async()=>{
    const {gameState}=await import('/src/game/state/GameState.ts');
    const s=window.__game.scene.getScene('GameScene');
    window.__game.scene.getScene('UIScene').refresh();
    s.buildStatusPanel();
    return{boons:gameState.equippedBoons.map(b=>b.id),toast:document.querySelector('#upgrade-get').textContent,
      status:document.querySelector('#status-panel-body').textContent,
      statusIcons:document.querySelectorAll('.status-boon svg').length,
      hudIconKeys:window.__game.scene.getScene('UIScene').boonChipLayer.list.filter(e=>e.type==='Image').map(e=>e.texture.key),
      wrongHudText:window.__game.scene.getScene('UIScene').boonChipLayer.list.filter(e=>e.type==='Text').map(e=>e.text)};
  });
  assert.ok(selected.boons.includes('c-pass-heal'));
  assert.doesNotMatch(selected.toast,/passive|schoolC/);
  assert.doesNotMatch(selected.status,/passive|schoolC/);
  assert.equal(selected.statusIcons,1);
  // HUD 祝福芯片：旧版 UI 直接把图标键当文字画（add.text(cx,cy,b.icon)），
  // 这里按旧版行为记录，而不是断言后来的图标纹理修复。
  assert.deepEqual(selected.hudIconKeys,[]);
  assert.equal(selected.wrongHudText.includes('passive'),true,
    '旧版 HUD 芯片本就把图标键当文字渲染；改回图标纹理需用户确认');
  // A cancelled old overlay's async fade must not close a newly opened choice.
  await page.evaluate(()=>{
    const s=window.__game.scene.getScene('GameScene');
    s.showUpgradeSelection();
    s.closeBoonOverlay();
    s.showUpgradeSelection();
  });
  await page.waitForTimeout(600);
  assert.equal(await page.locator('#upgrade-overlay').evaluate(e=>e.classList.contains('show')&&!e.classList.contains('fade-out')),true);
  assert.equal(await page.locator('#boon-navigation').count(),1);
  assert.equal(await page.locator('#boon-confirm').count(),1);
  await page.locator('#upgrade-skip').click();
  writeFileSync(`${out}/report.json`,JSON.stringify({report,layouts,selected,errors},null,2));
  assert.deepEqual(errors,[]);
  console.log({title:report.title,cardFonts:report.cardFonts,icons:report.icons,layouts:layouts.length,selected,errors});
}finally{await browser.close();}
