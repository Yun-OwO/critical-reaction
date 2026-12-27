import { MAX_WEAPON_LEVEL, type WeaponId } from '../game/data/weapons';

/**
 * 武器本体预览（武器架卡片）。
 *
 * 视觉语言沿用光场样稿（texture-study.html）：青→蓝→紫细线灯管、0.2~0.6
 * 半透明切面、宽/窄双层辉光 + 白芯三层发光；刀身与枪管只画承载光路的骨架，
 * 命中判定与平衡数值一律不在这里，也不在这里生成战斗实体。
 *
 * 路径使用各自局部坐标系（刀身/炮管），外层 rotation 只决定展示角度。
 * 所有局部 paint server 以 `wp-${id}-` 为前缀，避免同页两张卡串色。
 */

interface WeaponDrawing {
  angle: number;
  /** 本体外轮廓：多层折面 + 护手/散热翼/分叉尖端或炮口制退器。 */
  profile: string;
  /** 沿轮廓内侧敷设的灯管回路（主发光层，独立于升级光束）。 */
  rim: string;
  /** 悬浮在本体外围的校准弧与场线，加强轮廓的华丽度。 */
  fieldwork: string;
  /** 切面明暗、排线、散热槽、电极齿与接头细节。 */
  details: string;
  /** 常亮的基础光路（等级 1 即有）。 */
  field: string;
  /** 随等级逐段点亮的支路光路，按等级顺序拼接（保持前缀增长）。 */
  modules: string[];
  /** 每级一对的感应线圈（远侧 + 近侧各 level 个）。 */
  coils: number[];
  /** 电流扫掠路径（升级点亮动画复用）。 */
  sweep: string;
  /** 发光电极节点：[x, y, 半径]。 */
  nodes: [number, number, number][];
}

const sword: WeaponDrawing = {
  angle: -14,
  profile: 'M12 82L20 73H28L34 67L44 69L50 77H92L99 62L110 56L119 64L126 73L140 67L158 69L172 61L310 60Q376 58 424 51L445 45L440 57L462 60L472 66L456 72L447 81Q412 91 350 93H260L244 101H222L210 93H142L126 102L116 98L108 90H99L92 94H50L44 90L34 96L27 90L19 90Z',
  rim: 'M18 82H88L100 78 110 65 126 79 142 76 172 72H310Q376 70 424 62L450 62M142 84H254Q342 84 416 76M100 88 114 92 128 86M36 74 42 82 36 90M445 48 434 66 447 80M24 90 34 82 44 90M108 60 116 70 126 72M160 66 168 78 180 72M260 66 268 78 280 72M356 62 364 74 376 68',
  fieldwork: 'M126 48Q240 34 392 42M150 112Q286 122 428 96M108 46 96 38M260 44V36M330 46V38M410 34L448 28',
  details: `
    <path d="M140 68L172 61H310Q376 58 424 51L445 45 440 57 424 60H172L142 76Z" fill="#79f5ff" fill-opacity=".3"/>
    <path d="M142 84H254Q342 84 416 76L447 81Q412 91 350 93H260L244 101H222L210 93H142Z" fill="#4c78ff" fill-opacity=".28"/>
    <path d="M172 61L310 60Q376 58 424 51L404 66H172Z" fill="#bcffff" fill-opacity=".24"/>
    <path d="M144 76H310Q380 74 424 64L440 57" stroke="#d6ffff" stroke-width="1.3"/>
    <path d="M156 86H300Q374 85 434 74M150 90H246M254 90H344" stroke="#8d8eff" stroke-width="1.15"/>
    ${Array.from({ length: 11 }, (_, i) => `<path d="M${182 + i * 21} 91l6 4 6-4" stroke="#a8ebff" stroke-width=".9"/>`).join('')}
    ${Array.from({ length: 9 }, (_, i) => `<path d="M${190 + i * 25} 64v5" stroke="#8ff6ff" stroke-width="1.1"/>`).join('')}
    <path d="M50 77H92L98 91H50L44 90 50 77Z" fill="#0c1846" fill-opacity=".55"/>
    <path d="M17 81H95M22 88H92M25 92H90" stroke="#a8d7ff"/>
    ${Array.from({ length: 12 }, (_, i) => `<path d="M${24 + 5 * i} 78l4 5-4 6 6-4-3-7" stroke-width=".8"/>`).join('')}
    <path d="M16 82L22 76H28V91H21L16 88ZM88 77L94 66H102V93H88Z" fill="#8299ff" fill-opacity=".44"/>
    <path d="M95 77L101 62 110 56 119 64 126 73 140 67 130 79 116 73 107 82V92L116 98H101L95 92Z" fill="#437ae0" fill-opacity=".48"/>
    <path d="M99 62L110 56 119 64M102 82L112 70 119 70 126 76M95 88H101L110 97H119L135 88M112 79H127L138 85H116Z" stroke="#b3fbff"/>
    <path d="M120 94L131 87H152L160 91 149 96H125Z" fill="#7148ec" fill-opacity=".48"/>
    <path d="M424 51L445 45 440 57 462 60 472 66 456 72 447 81 424 76Z" fill="#4aa8ff" fill-opacity=".36"/>
    <path d="M432 56L452 60M430 72L452 68M440 57L462 60 456 72 447 74" stroke="#d8ffff" stroke-width="1.2"/>
    <path d="M100 78L104 70H109M116 95L125 87H142M17 82H23V88H17" stroke="#c6ffff" stroke-width="1.5"/>
    <path d="M114 82H142M160 79H198" stroke="#e7ffff" stroke-dasharray="2 3"/>`,
  field: 'M22 82H94L109 77L126 88H257Q355 90 403 82Q439 77 464 63M142 74H310Q376 72 424 62',
  modules: [
    'M93 83H102L111 73H118L128 80H158',
    'M153 95H286Q341 95 382 89',
    'M161 72H263M270 72H309Q370 72 405 67M102 97H115L126 89',
    'M174 101H247L258 96M303 96Q392 94 453 72M110 65H126L135 72',
    'M44 82H92M188 88H240Q320 88 392 80M348 64H420',
    'M24 75L34 82 24 90M126 72L140 84 158 74M424 58L448 66 424 74'
  ],
  coils: [110, 142, 178, 224, 286],
  sweep: 'M23 85H105L129 90H257Q355 90 403 82Q439 77 464 63',
  nodes: [[34, 82, 3], [110, 77, 4], [126, 93, 2.2], [172, 76, 2.4], [300, 74, 2.4], [450, 63, 3.4]]
};

// Fixed turntable below the trainable breech. Top facets and near wall do not
// share outlines: the offset is the parallax of the three-quarter projection.
const carriage = (key: string): string => `
  <ellipse cx="121" cy="140" rx="106" ry="15" fill="#050818" fill-opacity=".58"/>
  <ellipse cx="121" cy="135" rx="88" ry="12" fill="#2e7bff" fill-opacity=".28" filter="url(#${key}-halo)"/>
  <path d="M36 111V129Q106 160 205 131V112Z" fill="#342e79" fill-opacity=".47"/>
  <ellipse cx="120" cy="113" rx="84" ry="20" fill="#1c4479" fill-opacity=".58"/>
  <ellipse cx="120" cy="111" rx="76" ry="16" stroke="#9b93ff"/>
  <ellipse cx="120" cy="111" rx="62" ry="12" stroke="#6cfbff" stroke-width=".8" stroke-dasharray="18 6 3 6"/>
  <path d="M36 119Q101 148 205 122M57 127V136M64 129V138M83 134V142M159 135V141M170 133V139M186 129V136" stroke="#6cfbff" stroke-width="1.2"/>
  <path d="M98 128 88 140M142 128 152 140M120 129V142" stroke="#b5b8ff" stroke-width=".9"/>
  <path d="M54 105 75 79H163L184 108 158 125H92Z" fill="#305dc1" fill-opacity=".43"/>
  <path d="M54 105L92 119H162L184 108M106 122H147M156 129L179 125M60 124L81 129" stroke="#6cfbff" stroke-width="1.5"/>`;

const cannon: WeaponDrawing = {
  angle: -8,
  profile: 'M18 60L36 42L44 32H120L136 36L154 48H182L194 43H232L248 56H398L408 52H438L452 58L468 64V90L452 96L438 102H408L398 96H248L234 104H184L166 114H58L34 104L18 94Z',
  rim: 'M30 62L46 44H118L142 56 160 70H244L256 68H400L414 66H454M50 82H114L130 96H158L180 84H242L256 88H400L414 90H452M80 36V48M103 36V48M418 62V90M446 62V92',
  fieldwork: 'M188 34H388L404 28M182 126H376L390 120M454 46L470 44M454 112L470 114M266 44V36M350 44V36',
  details: `
    <path d="M18 60L36 42L44 32H120L136 36L154 48L141 66H53Z" fill="#7bc7ff" fill-opacity=".43"/>
    <path d="M18 60L53 66 64 109 34 104 18 94Z" fill="#6869d7" fill-opacity=".4"/>
    <path d="M53 66H141L165 49 184 62 176 96 151 110H64Z" fill="#173775" fill-opacity=".52"/>
    <path d="M32 58L54 44H114L100 56H64ZM57 41V31L69 25H100V40M57 31H86L100 25M86 31V40M70 25V16M75 25V19" stroke="#c8edff"/>
    <path d="M44 32H120L136 36 120 42H52ZM58 104H154L166 114H60L34 104Z" fill="#6fa4ff" fill-opacity=".34"/>
    <path d="M28 70L47 73 51 98M30 78L47 81M31 85L48 88M68 73H97L102 101H75Z" stroke="#c8edff"/>
    ${Array.from({ length: 6 }, (_, i) => `<path d="M${74 + 4 * i} 77l3 17" stroke="#8998ff"/>`).join('')}
    <path d="M102 58L119 45H141L123 59ZM59 70H139L146 64M157 57L177 67 172 90 157 100"/>
    <ellipse cx="131" cy="82" rx="25" ry="23" fill="#112756" fill-opacity=".55"/>
    <ellipse cx="131" cy="82" rx="19" ry="18" stroke="#b49cff" stroke-dasharray="14 5 6 3"/>
    <ellipse cx="131" cy="82" rx="13" ry="12" fill="#62c6ff" fill-opacity=".36" stroke="#9beeff"/>
    <path d="M131 70L141 76V88L131 94 121 88V76Z" fill="#78e6ff" fill-opacity=".44"/>
    <path d="M121 82H141M131 72V92" stroke="#e2ffff" stroke-width=".9"/>
    <path d="M176 62H233L253 68 240 75H183ZM176 98L185 87H241L251 92 236 99Z" fill="#7dc3ff" fill-opacity=".42"/>
    <path d="M183 64V97M195 64V97M228 64V97M235 64V97M195 72H228M195 89H228"/>
    ${Array.from({ length: 7 }, (_, i) => `<path d="M${268 + i * 19} 59l4 7M${268 + i * 19} 97l4-7" stroke="#8ee9ff" stroke-width=".9"/>`).join('')}
    <path d="M242 75L253 68H398L408 63H438L452 58 468 64 448 74H403L398 78H243ZM245 84H398L408 87H448V95H416L407 91H253Z" fill="#78acff" fill-opacity=".35"/>
    <path d="M252 70H410L421 65H445M252 89H405L417 93H440M197 63H224" stroke="#d8fcff"/>
    <path d="M259 67V92M265 67V92M381 67V92M387 67V92M414 65V94M423 64V94M433 64V94"/>
    <path d="M448 73L468 64V90L448 95Z" fill="#14175f" fill-opacity=".56"/>
    <path d="M452 76L462 73V85L452 89Z" stroke="#b2fcff"/>
    <path d="M408 52L438 58 452 58M408 96L438 102 452 96" stroke="#9be6ff" stroke-width="1.3"/>`,
  field: 'M46 60H118L154 76H176M122 86H140M172 80H406L416 81H450M452 76L460 73V85L452 89ZM36 88H56L64 104H150',
  modules: [
    'M73 67H141L155 56 168 63M187 67H228',
    'M267 65H373L383 61H410M268 95H373L383 99H410',
    'M120 55L134 45H149L172 54M107 86A24 23 0 0 0 151 99M281 73H368M281 87H368',
    'M197 59H232L251 64H265M197 102H232L251 96H265M413 60H447L462 65M413 99H449L464 91',
    'M44 44H118L140 52M60 99H154L176 108M300 59H396M300 97H396',
    'M122 66A15 15 0 0 1 140 86M122 98A16 16 0 0 1 140 80M424 68V90M444 66V92'
  ],
  coils: [210, 254, 299, 348, 408],
  sweep: 'M57 83H107L121 86H138L168 80H449L462 78',
  nodes: [[131, 82, 6], [84, 34, 2.2], [210, 80, 3], [320, 79, 2.2], [452, 79, 3.4]]
};

const drawings: Record<WeaponId, WeaponDrawing> = {
  'platinum-knife': sword,
  'reaction-cannon': cannon
};

/** Each weapon is shown once; prefix every local paint server to prevent cross-panel tint leaks. */
export function weaponPreview(id: WeaponId, level: number, upgraded = false): string {
  const draw = drawings[id];
  const normalized = MAX_WEAPON_LEVEL > 1 ? (level - 1) / (MAX_WEAPON_LEVEL - 1) : 1;
  const steps = Math.round(normalized * draw.modules.length);
  const key = `wp-${id}`;
  const isCannon = id === 'reaction-cannon';
  const paths = [draw.field, ...draw.modules.slice(0, steps)].join(' ');
  // Far and near arcs straddle the weapon instead of sitting on top of it.
  // One coil pair per weapon level; each pair carries a cross-brace as one path.
  const rings = (near: boolean) => draw.coils.slice(0, level).map((cx, i) => {
    const cy = isCannon ? 80 : 84;
    const ry = (isCannon ? 32 : 26) - i * 1.6;
    const rx = isCannon ? 10 : 7;
    const d = `M${cx} ${cy - ry}a${rx} ${ry} 0 0 ${near ? 1 : 0} 0 ${2 * ry}M${cx - rx} ${cy - ry * .55}Q${cx} ${cy} ${cx + rx} ${cy + ry * .55}`;
    return `<path class="wp-winding" d="${d}" pathLength="100" stroke="${near ? '#acfcff' : '#9a7aff'}" stroke-dasharray="31 4 8 3 48 6" stroke-opacity="${near ? '.86' : '.46'}"/>`;
  }).join('');
  const nodes = draw.nodes.map(([x, y, r]) => `
      <g class="wp-node">
        <circle cx="${x}" cy="${y}" r="${r * 3.2}" fill="url(#${key}-core)" fill-opacity=".5"/>
        <circle cx="${x}" cy="${y}" r="${r * 1.35}" stroke="#baf8ff" stroke-width=".9" stroke-opacity=".8"/>
        <circle cx="${x}" cy="${y}" r="${r * .55}" fill="#f2ffff" opacity=".95"/>
        <path d="M${x - r * 2.4} ${y}h${r * 4.8}M${x} ${y - r * 2.4}v${r * 4.8}" stroke="#8ef1ff" stroke-width=".5" stroke-opacity=".55"/>
      </g>`).join('');
  return `<svg class="wp-preview" data-level="${level}" viewBox="0 0 480 168" aria-hidden="true" focusable="false" fill="none" stroke-linejoin="round" stroke-linecap="round">
    <defs>
      <linearGradient id="${key}-glass" x2="0" y2="1">
        <stop stop-color="#84faff" stop-opacity=".52"/><stop offset=".48" stop-color="#295ace" stop-opacity=".24"/>
        <stop offset=".7" stop-color="#4135ad" stop-opacity=".36"/><stop offset="1" stop-color="#ae9eff" stop-opacity=".48"/>
      </linearGradient>
      <linearGradient id="${key}-beam-color">
        <stop stop-color="#7defff"/><stop offset=".45" stop-color="#318bff"/><stop offset="1" stop-color="${level === MAX_WEAPON_LEVEL ? '#c26cff' : '#8efbff'}"/>
      </linearGradient>
      <radialGradient id="${key}-core">
        <stop stop-color="#e8ffff" stop-opacity=".55"/><stop offset=".45" stop-color="#59c8ff" stop-opacity=".36"/>
        <stop offset="1" stop-color="#6b5cff" stop-opacity=".2"/>
      </radialGradient>
      <filter id="${key}-blur" filterUnits="userSpaceOnUse" x="-8" y="-6" width="500" height="185" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="5"/></filter>
      <filter id="${key}-halo" filterUnits="userSpaceOnUse" x="-24" y="-20" width="540" height="215" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="11"/></filter>
      <path id="${key}-body" d="${draw.profile}"/>
      <path id="${key}-rim" d="${draw.rim}"/>
      <path id="${key}-fieldwork" d="${draw.fieldwork}"/>
      <path id="${key}-beam" d="${paths}"/>
    </defs>
    <g class="wp-hologram" stroke="#77c6fa" stroke-width="1.05">
      ${isCannon ? carriage(key) : ''}
      <g transform="rotate(${draw.angle} 240 84)">
        <use class="wp-aura" href="#${key}-body" transform="translate(2 12)" fill="#1c5bd4" fill-opacity=".32" stroke="#49c8ff" stroke-width="10" filter="url(#${key}-halo)"/>
        <use class="wp-aura" href="#${key}-fieldwork" stroke="#8e7aff" stroke-width="7" stroke-opacity=".4" filter="url(#${key}-halo)"/>
        <use href="#${key}-fieldwork" stroke="#9eeeff" stroke-width=".9" stroke-opacity=".62"/>
        <use href="#${key}-body" transform="translate(2 15)" fill="#01081c" fill-opacity=".59" stroke="none" filter="url(#${key}-blur)"/>
        ${rings(false)}
        <use href="#${key}-body" transform="translate(3 5)" fill="#301c86" fill-opacity=".42" stroke="#6869d1"/>
        <use href="#${key}-body" fill="url(#${key}-glass)" stroke="#92eaff" stroke-width="1.45"/>
        ${draw.details}
        <use class="wp-rim" href="#${key}-rim" stroke="url(#${key}-beam-color)" stroke-width="7" stroke-opacity=".6" filter="url(#${key}-blur)"/>
        <use href="#${key}-rim" stroke="#a6f8ff" stroke-width="2"/>
        <use href="#${key}-rim" stroke="#f0ffff" stroke-width=".85"/>
        <use class="wp-corona" href="#${key}-beam" stroke="url(#${key}-beam-color)" stroke-width="${11 + steps * 1.5}" stroke-opacity=".5" filter="url(#${key}-halo)"/>
        <use class="wp-corona" href="#${key}-beam" stroke="url(#${key}-beam-color)" stroke-width="${8 + steps}" filter="url(#${key}-blur)"/>
        <use href="#${key}-beam" stroke="url(#${key}-beam-color)" stroke-width="3.2"/>
        <use href="#${key}-beam" stroke="#e1ffff" stroke-width="1.2"/>
        ${nodes}
        ${rings(true)}
        <path class="wp-current" d="${draw.sweep}" pathLength="100" stroke="#fff" stroke-width="2.6" stroke-dasharray="9 100" stroke-dashoffset="9"/>
        ${upgraded ? `<path class="wp-pulse" d="${draw.sweep}" pathLength="100" stroke="#edfdff" stroke-width="6" stroke-dasharray="15 105" stroke-dashoffset="15"/>` : ''}
      </g>
    </g>
  </svg>`;
}
