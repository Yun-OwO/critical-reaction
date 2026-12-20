// Run with node tools/bake-fields.mjs. Runtime never parses or redraws SVG per frame.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const destination = 'assets/fields';
mkdirSync(destination, {recursive:true});
const browser = await chromium.launch();
const study = ['hydrogen-core', 'free-radical', 'boss-electrolysis'];
const manifest = {};
try {
  const page = await browser.newPage({reducedMotion:'reduce'});
  await page.goto(pathToFileURL(resolve('texture-study.html')).href);
  for (const dir of ['actors','enemies','icons']) {
    for (const file of readdirSync(`assets/sprites/${dir}`).sort().filter(f=>f.endsWith('.svg'))) {
      const key = file.slice(0,-4), path = `assets/sprites/${dir}/${file}`;
      const source = readFileSync(path,'utf8');
      const index = study.indexOf(key);
      const boss = key.startsWith('boss-');
      const frames = [64,32,25][index] ?? 16;
      const cols = Math.ceil(Math.sqrt(frames));
      const width = boss ? 384 : key === 'hydrogen-core' ? 128 : key === 'polymer' ? 112 : key.startsWith('room-') ? 80 : 96;
      const height = width === 80 ? 88 : width;
      const {url,poster} = await page.evaluate(async ({index,source,width,height,frames,cols})=>{
        const canvas = document.createElement('canvas');
        canvas.width = width*cols; canvas.height = height*Math.ceil(frames/cols);
        const ctx = canvas.getContext('2d');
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
          await img.decode();ctx.drawImage(img,i%cols*width,Math.floor(i/cols)*height,width,height);
        }
        return {url:canvas.toDataURL('image/webp',.94),poster};
      },{source,index,width,height,frames,cols});
      if(poster)writeFileSync(path,poster);
      writeFileSync(`${destination}/${key}.webp`,Buffer.from(url.split(',')[1],'base64'));
      manifest[key]={width,height,frames,cols,duration:[6400,3000,2400][index]??(boss?2100:dir==='icons'?1800:1400)};
      console.log(key,frames);
    }
  }
  writeFileSync('src/game/visual/fieldSheets.json',JSON.stringify(manifest,null,2)+'\n');
} finally { await browser.close(); }
