import { MAX_WEAPON_LEVEL, type WeaponId } from '../game/data/weapons';

// The paths are in the local coordinate systems of the blade and the barrel.
// Only the blade edge carries a cutting beam; the spine is a passive light guide.
const sword = {
  angle: -14,
  profile: 'M15 82L21 78H95L103 68 123 67 135 76H309Q405 76 464 63Q439 78 403 83Q355 91 257 91H136L119 101 101 99 94 91H21L15 88Z',
  details: `
    <path d="M135 76H309Q405 76 464 63Q402 82 310 83H142Z" fill="#79f5ff" fill-opacity=".28"/>
    <path d="M135 76H309Q405 76 464 63M142 80H309Q386 80 436 70" stroke="#bdffff"/>
    <path d="M156 85H304Q376 85 436 74M141 94H229M240 94H247" stroke="#8d8eff"/>
    <path d="M21 78H94L101 84 94 91H21L15 87V82Z" fill="#0c1846" fill-opacity=".6"/>
    <path d="M17 81H95M22 88H92M25 92H90" stroke="#a8d7ff"/>
    ${Array.from({ length: 13 }, (_, i) => `<path d="M${25 + 5*i} 79l4 4-4 6 6-4-3-6" stroke-width=".8"/>`).join('')}
    <path d="M16 82L22 77H28V92H21L16 88ZM88 78L94 76H99V93H88Z" fill="#8299ff" fill-opacity=".44"/>
    <path d="M95 77L101 66H124L140 79H129L118 73H111L107 82V92L116 98H101L95 92Z" fill="#437ae0" fill-opacity=".48"/>
    <path d="M103 75L112 70H119L124 74M95 88H101L110 97H119L135 88M112 79H127L138 85H116Z" stroke="#b3fbff"/>
    <path d="M120 94L131 87H152L160 91 149 96H125Z" fill="#7148ec" fill-opacity=".48"/>
    <path d="M100 78L104 70H109M116 95L125 87H142M17 82H23V88H17" stroke="#c6ffff" stroke-width="1.5"/>
    <path d="M114 82H142M160 79H198" stroke="#e7ffff" stroke-dasharray="2 3"/>`,
  field: 'M125 90H257Q355 90 403 82Q439 77 464 63',
  modules: [
    'M93 83H102L111 73H118L128 80H158',
    'M153 95H286Q341 95 382 89',
    'M161 72H263M270 72H309Q370 72 405 67M102 97H115L126 89',
    'M174 101H247L258 96M303 96Q392 94 453 72M110 65H126L135 72'
  ],
  coils: [116,144,177,222,279],
  sweep: 'M23 85H105L129 90H257Q355 90 403 82Q439 77 464 63'
};

// Fixed turntable below the trainable breech. Top facets and near wall do not
// share outlines: the offset is the parallax of the three-quarter projection.
const carriage = `
  <ellipse cx="121" cy="142" rx="103" ry="14" fill="#050818" fill-opacity=".58"/>
  <path d="M36 116V134Q106 165 205 136V117Z" fill="#342e79" fill-opacity=".47"/>
  <ellipse cx="120" cy="118" rx="84" ry="20" fill="#1c4479" fill-opacity=".58"/>
  <ellipse cx="120" cy="116" rx="76" ry="16" stroke="#9b93ff"/>
  <path d="M36 124Q101 153 205 127M57 132V141M64 134V143M83 139V147M159 140V146M170 138V144M186 134V141"/>
  <path d="M54 110 75 84H163L184 113 158 130H92Z" fill="#305dc1" fill-opacity=".43"/>
  <path d="M54 110L92 124H162L184 113M106 127H147M156 134L179 130M60 129L81 134" stroke="#6cfbff" stroke-width="1.5"/>`;

const cannon = {
  angle: -8,
  profile: 'M22 62L50 40H122L164 48 183 61H234L253 68H410L418 62H449L464 69V87L450 95H415L408 91H252L236 98H176L153 110H60L22 94Z',
  details: `
    <path d="M23 62L51 40H122L164 48 141 66H53Z" fill="#7bc7ff" fill-opacity=".43"/>
    <path d="M23 62L53 66 64 109 23 94Z" fill="#6869d7" fill-opacity=".4"/>
    <path d="M53 66H141L165 49 184 62 175 96 151 110H64Z" fill="#173775" fill-opacity=".52"/>
    <path d="M32 58L54 44H114L100 56H64ZM57 41V31L69 25H100V40M57 31H86L100 25M86 31V40M70 25V16M75 25V19"/>
    <path d="M28 70L47 73 51 98M30 78L47 81M31 85L48 88M68 73H97L102 101H75Z" stroke="#c8edff"/>
    ${Array.from({length: 6}, (_, i) => `<path d="M${74 + 4*i} 77l3 17" stroke="#8998ff"/>`).join('')}
    <path d="M102 58L119 45H141L123 59ZM59 70H139L146 64M157 57L177 67 172 90 157 100"/>
    <ellipse cx="131" cy="86" rx="21" ry="20" fill="#112756" fill-opacity=".55"/>
    <ellipse cx="131" cy="86" rx="16" ry="15" stroke="#b49cff" stroke-dasharray="12 4 5 2"/>
    <path d="M131 76L140 81V91L131 96 122 91V81Z" fill="#62c6ff" fill-opacity=".36"/>
    <path d="M176 62H233L253 68 240 75H183ZM176 98L185 87H241L251 92 236 99Z" fill="#7dc3ff" fill-opacity=".42"/>
    <path d="M183 64V97M195 64V97M228 64V97M235 64V97M195 72H228M195 89H228"/>
    <path d="M242 75L253 68H408L419 63H449L462 69 447 74H403L398 78H243ZM245 84H398L408 87H448V95H416L407 91H253Z" fill="#78acff" fill-opacity=".35"/>
    <path d="M252 70H410L421 65H445M252 89H405L417 93H440M197 63H224" stroke="#d8fcff"/>
    <path d="M259 67V92M265 67V92M381 67V92M387 67V92M414 65V94M423 64V94M433 64V94"/>
    <path d="M448 73L464 69V87L448 95Z" fill="#14175f" fill-opacity=".56"/>
    <path d="M452 76L460 73V85L452 89Z" stroke="#b2fcff"/>`,
  field: 'M122 86H140M172 80H406L416 81H450M452 76L460 73V85L452 89Z',
  modules: [
    'M73 67H141L155 56 168 63M187 67H228',
    'M267 65H373L383 61H410M268 95H373L383 99H410',
    'M120 55L134 45H149L172 54M107 86A24 23 0 0 0 151 99M281 73H368M281 87H368',
    'M197 59H232L251 64H265M197 102H232L251 96H265M413 60H447L462 65M413 99H449L464 91'
  ],
  coils: [210,254,299,348,408],
  sweep: 'M57 83H107L121 86H138L168 80H449L462 78'
};

const drawings = { 'platinum-knife': sword, 'reaction-cannon': cannon };

/** Each weapon is shown once; prefix every local paint server to prevent cross-panel tint leaks. */
export function weaponPreview(id: WeaponId, level: number, upgraded = false): string {
  const draw = drawings[id];
  const normalized = MAX_WEAPON_LEVEL > 1 ? (level - 1) / (MAX_WEAPON_LEVEL - 1) : 1;
  const steps = Math.round(normalized * draw.modules.length);
  const key = `wp-${id}`;
  const isCannon = id === 'reaction-cannon';
  const paths = [draw.field, ...draw.modules.slice(0, steps)].join(' ');
  // Far and near arcs straddle the weapon instead of sitting on top of it.
  const rings = (near: boolean) => draw.coils.slice(0, steps + 1).map((cx, i) => {
    const cy = isCannon ? 80 : 84;
    const ry = (isCannon ? 30 : 24) - i * 1.8;
    return `<path class="wp-winding" d="M${cx} ${cy - ry}a${isCannon ? 9 : 6} ${ry} 0 0 ${near ? 1 : 0} 0 ${2 * ry}" pathLength="100" stroke="${near ? '#acfcff' : '#9a7aff'}" stroke-dasharray="31 4 8 3 48 6" stroke-opacity="${near ? '.86' : '.46'}"/>`;
  }).join('');
  return `<svg class="wp-preview" data-level="${level}" viewBox="0 0 480 168" aria-hidden="true" focusable="false" fill="none" stroke-linejoin="round" stroke-linecap="round">
    <defs>
      <linearGradient id="${key}-glass" x2="0" y2="1">
        <stop stop-color="#84faff" stop-opacity=".52"/><stop offset=".48" stop-color="#295ace" stop-opacity=".24"/>
        <stop offset=".7" stop-color="#4135ad" stop-opacity=".36"/><stop offset="1" stop-color="#ae9eff" stop-opacity=".48"/>
      </linearGradient>
      <linearGradient id="${key}-beam-color">
        <stop stop-color="#7defff"/><stop offset=".45" stop-color="#318bff"/><stop offset="1" stop-color="${level === MAX_WEAPON_LEVEL ? '#c26cff' : '#8efbff'}"/>
      </linearGradient>
      <filter id="${key}-blur" filterUnits="userSpaceOnUse" x="-8" y="-6" width="500" height="185" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="5"/></filter>
      <path id="${key}-body" d="${draw.profile}"/>
      <path id="${key}-beam" d="${paths}"/>
    </defs>
    <g class="wp-hologram" stroke="#77c6fa" stroke-width="1.05">
      ${isCannon ? carriage : ''}
      <g transform="rotate(${draw.angle} 240 84)">
        <use href="#${key}-body" transform="translate(2 15)" fill="#01081c" fill-opacity=".59" stroke="none" filter="url(#${key}-blur)"/>
        ${rings(false)}
        <use href="#${key}-body" transform="translate(3 5)" fill="#301c86" fill-opacity=".42" stroke="#6869d1"/>
        <use href="#${key}-body" fill="url(#${key}-glass)" stroke="#92eaff" stroke-width="1.45"/>
        ${draw.details}
        <use class="wp-corona" href="#${key}-beam" stroke="url(#${key}-beam-color)" stroke-width="${8 + steps}" filter="url(#${key}-blur)"/>
        <use href="#${key}-beam" stroke="url(#${key}-beam-color)" stroke-width="3.2"/>
        <use href="#${key}-beam" stroke="#e1ffff" stroke-width="1.2"/>
        ${rings(true)}
        <path class="wp-current" d="${draw.sweep}" pathLength="100" stroke="#fff" stroke-width="2.6" stroke-dasharray="9 100" stroke-dashoffset="9"/>
        ${upgraded ? `<path class="wp-pulse" d="${draw.sweep}" pathLength="100" stroke="#edfdff" stroke-width="6" stroke-dasharray="15 105" stroke-dashoffset="15"/>` : ''}
      </g>
    </g>
  </svg>`;
}
