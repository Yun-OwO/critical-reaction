// Run with node tools/bake-fields.mjs. Runtime never parses or redraws SVG per frame.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const destination = 'assets/fields';
mkdirSync(destination, {recursive:true});
const only = process.argv[2] || '';
const browser = await chromium.launch();
const study = ['hydrogen-core', 'free-radical', 'boss-electrolysis'];
// Every field texture is an animated visual surface. Bake enough distinct samples
// for a 60Hz (or faster) presentation cadence while preserving each asset's cycle.
// This intentionally includes actors and bosses; their older 8-12fps atlases were
// the remaining source of visibly stepped motion on high-refresh Android panels.
const minFieldFps = 60;
const maxAtlasSide = 4096;
// For a single asset, preserve the already-baked atlas manifest and avoid rewriting
// unrelated textures. No argument rebuilds every field atlas at the new cadence.
const manifest = only ? JSON.parse(readFileSync('src/game/visual/fieldSheets.json','utf8')) : {};
try {
  const page = await browser.newPage({reducedMotion:'reduce'});
  await page.goto(pathToFileURL(resolve('texture-study.html')).href);
  for (const dir of ['actors','enemies','icons']) {
    for (const file of readdirSync(`assets/sprites/${dir}`).sort().filter(f=>f.endsWith('.svg') && (!only || f === `${only}.svg`))) {
      const key = file.slice(0,-4), path = `assets/sprites/${dir}/${file}`;
      const source = readFileSync(path,'utf8');
      const index = study.indexOf(key);
      const boss = key.startsWith('boss-');
      const duration = [6400,3000,2400][index] ?? (boss ? 2100 : dir === 'icons' ? 1800 : 1400);
      const frames = Math.max([64,32,25][index] ?? 16, Math.ceil(duration * minFieldFps / 1000));
      const width = boss ? 384 : key === 'hydrogen-core' ? 128 : key === 'polymer' ? 112 : key.startsWith('room-') ? 80 : 96;
      const height = width === 80 ? 88 : width;
      const cols = Math.min(Math.ceil(Math.sqrt(frames)), Math.floor(maxAtlasSide / width));
      const framesPerPage = cols * Math.floor(maxAtlasSide / height);
      const atlasPages = Array.from({length: Math.ceil(frames / framesPerPage)}, (_, pageIndex) => {
        const frameStart = pageIndex * framesPerPage;
        const pageFrames = Math.min(framesPerPage, frames - frameStart);
        return { frameStart, frames: pageFrames, cols, pageIndex };
      });
      const pageResults = await page.evaluate(async ({index,source,width,height,frames,atlasPages})=>{
        const canvases = atlasPages.map(atlas => {
          const canvas = document.createElement('canvas');
          canvas.width = width * atlas.cols;
          canvas.height = height * Math.ceil(atlas.frames / atlas.cols);
          return { canvas, ctx: canvas.getContext('2d') };
        });
        const svg = new DOMParser().parseFromString(source,'image/svg+xml').documentElement;
        const box = svg.viewBox.baseVal;
        const moves = [...svg.querySelectorAll('[data-spin],[data-flow]')].map(el=>{
          const period = (el.getAttribute('stroke-dasharray')||'0').split(/[ ,]+/).reduce((a,b)=>a+Number(b),0);
          const offset = Number(el.getAttribute('stroke-dashoffset'));
          const transform = el.getAttribute('transform')||'';
          return t=>{
            if(el.dataset.flow)el.setAttribute('stroke-dashoffset',offset-period*t*Number(el.dataset.flow));
            if(el.dataset.spin)el.setAttribute('transform',`${transform} rotate(${360*t*Number(el.dataset.spin)} ${box.width/2} ${box.height/2})`);
          };
        });
        if(index<0&&!moves.length)throw Error('Missing motion track');
        let poster;
        for(let i=0;i<frames;i++){
          // The chase pulse and bipolar exchange repeat more often than the pilot orbit.
          const t=i/frames;
          let art=svg;
          if(index>=0){
            draw(t*8000);
            art=document.querySelectorAll('figure svg')[index].cloneNode(true);
            // The pilot rotates in game; only its suspended field belongs in the atlas.
            // Ground contact and reflected light are drawn separately in world space.
            if(index===0) art.querySelectorAll(':scope > ellipse').forEach(el=>el.remove());
            art.setAttribute('xmlns','http://www.w3.org/2000/svg');
            // Subpixel line cores need a wider base at gameplay resolution.
            for(const path of art.querySelectorAll('path')){
              const w=Number(path.getAttribute('stroke-width'));
              path.setAttribute('stroke-width',String(Number((w*(index===2?1.2:1.75)).toFixed(2))));
            }
          }else moves.forEach(move=>move(t));
          art.setAttribute('width',width);art.setAttribute('height',height);
          const text=new XMLSerializer().serializeToString(art);
          if(!i && index>=0){
            // Only the fallback needs the original import coordinate system.
            const units = index === 2 ? 192 : width;
            art.setAttribute('viewBox', `0 0 ${units} ${units}`);
            const projection = document.createElementNS(art.namespaceURI, 'g');
            projection.setAttribute('transform', `translate(${units/2} ${units/2}) scale(${units/400})`);
            for (const child of [...art.children]) if (child.localName !== 'defs') projection.append(child);
            art.append(projection);
            poster=new XMLSerializer().serializeToString(art).replace(/>\s*</g,'>\n<')+'\n';
          }
          const img=new Image();img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(text);
          await img.decode();
          const atlas = atlasPages.find(item => i >= item.frameStart && i < item.frameStart + item.frames);
          if (!atlas) throw Error(`No atlas page for texture index ${index}, frame ${i}`);
          const local = i - atlas.frameStart;
          canvases[atlas.pageIndex].ctx.drawImage(img, local % atlas.cols * width,
            Math.floor(local / atlas.cols) * height, width, height);
        }
        return {pages:canvases.map(({canvas})=>canvas.toDataURL('image/webp',.94)),poster};
      },{source,index,width,height,frames,atlasPages});
      const {poster} = pageResults;
      if(poster && !only)writeFileSync(path,poster);
      pageResults.pages.forEach((url,pageIndex)=>{
        const name = pageIndex === 0 ? `${key}.webp` : `${key}-p${pageIndex}.webp`;
        writeFileSync(`${destination}/${name}`,Buffer.from(url.split(',')[1],'base64'));
      });
      for (let pageIndex=pageResults.pages.length; ; pageIndex++) {
        try { unlinkSync(`${destination}/${key}-p${pageIndex}.webp`); } catch { break; }
      }
      manifest[key]={width,height,frames,cols,duration,pages:atlasPages.map(({frameStart,frames:pageFrames,cols:pageCols})=>({frameStart,frames:pageFrames,cols:pageCols}))};
      console.log(key,frames,`(${atlasPages.length} page${atlasPages.length===1?'':'s'})`);
    }
  }
  writeFileSync('src/game/visual/fieldSheets.json',JSON.stringify(manifest,null,2)+'\n');
} finally { await browser.close(); }
