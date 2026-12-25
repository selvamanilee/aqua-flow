/** Product drawings as plain SVG, 400 by 400. Used in the storefront when a product has no photo, and rendered to files for the demo catalogue. */
const C = { cap: '#0b6c9c', capDark: '#085479', body: '#a9d8ec', deep: '#6fbcdc', pale: '#d6eef7', shine: '#ffffff', stone: '#123f47', mid: '#2c6570', wood: '#c98f3d', woodDark: '#a87327', white: '#f7fbfb', grey: '#c9d8da', greyDark: '#9db6b8', dot: '#e0a100' };
const shadow = (rx: number, cy = 372): string => `<ellipse cx="200" cy="${cy}" rx="${rx}" ry="9" fill="${C.stone}" opacity=".14"/>`;
const bottle = (x: number, y: number, s: number): string => `<g transform="translate(${x} ${y}) scale(${s})">
  <rect x="-15" y="0" width="30" height="20" rx="4" fill="${C.cap}"/><rect x="-13" y="20" width="26" height="8" fill="${C.pale}"/>
  <path d="M-13 28h26c0 26 25 34 25 66v182c0 12-7 18-16 18h-44c-9 0-16-6-16-18V94c0-32 25-40 25-66z" fill="${C.body}"/>
  <path d="M-38 104h76v172c0 12-7 18-16 18h-44c-9 0-16-6-16-18z" fill="${C.deep}"/>
  <rect x="-38" y="132" width="76" height="78" fill="${C.white}"/><rect x="-38" y="132" width="76" height="8" fill="${C.cap}"/><rect x="-38" y="202" width="76" height="8" fill="${C.cap}"/>
  <path d="M-22 171c7-14 15-14 22 0s15 14 22 0" fill="none" stroke="${C.cap}" stroke-width="5" stroke-linecap="round"/>
  <path d="M-38 232h76M-38 252h76" stroke="${C.body}" stroke-width="5"/><rect x="-28" y="98" width="7" height="28" rx="3.5" fill="${C.shine}" opacity=".7"/></g>`;
/** `upside` is the jar on a stand: the water sits at the neck and the air at the base. */
const jar = (upside = false): string => `<g>
  <rect x="166" y="26" width="68" height="32" rx="7" fill="${C.cap}"/><rect x="166" y="46" width="68" height="12" fill="${C.capDark}"/><rect x="171" y="58" width="58" height="20" fill="${C.pale}"/>
  <path d="M171 78h58c4 24 73 26 73 78v186c0 16-10 26-26 26H124c-16 0-26-10-26-26V156c0-52 69-54 73-78z" fill="${C.pale}"/>
  ${upside ? `<path d="M171 58h58v20c4 24 73 26 73 78v166c-34 12-68-10-102 0s-68 10-102 0V156c0-52 69-54 73-78z" fill="${C.deep}"/>` : `<path d="M105 128c-5 8-7 17-7 28v186c0 16 10 26 26 26h152c16 0 26-10 26-26V156c0-11-2-20-7-28-32 12-60-9-95 0s-63 10-95 0z" fill="${C.deep}"/>`}
  <path d="M98 176h204v18H98zM98 222h204v18H98zM98 268h204v18H98zM98 314h204v18H98z" fill="${C.body}"/>
  <path d="M98 176h204M98 222h204M98 268h204M98 314h204" stroke="${C.cap}" stroke-width="3" opacity=".35"/>
  <path d="M126 122c-9 9-11 18-11 30v176" fill="none" stroke="${C.shine}" stroke-width="9" stroke-linecap="round" opacity=".75"/></g>`;
export const ART = {
  jar: shadow(108) + jar(),
  bottle: shadow(58, 376) + bottle(200, 30, 1.17),
  case: `${shadow(150)}${[92, 164, 236, 308].map((x) => bottle(x, 92, 0.78)).join('')}${[128, 200, 272].map((x) => bottle(x, 120, 0.82)).join('')}
    <path d="M52 262h296v84c0 12-8 20-20 20H72c-12 0-20-8-20-20z" fill="${C.cap}"/><path d="M52 262h296v14H52z" fill="${C.capDark}"/><path d="M150 318c17-32 33-32 50 0s33 32 50 0" fill="none" stroke="${C.white}" stroke-width="9" stroke-linecap="round"/>`,
  can: `${shadow(112)}<path d="M150 92V66c0-16 10-26 26-26h62c16 0 26 10 26 26v26" fill="none" stroke="${C.cap}" stroke-width="18"/><rect x="104" y="70" width="46" height="28" rx="6" fill="${C.cap}"/><path d="M110 98h34v18h-34z" fill="${C.pale}"/>
    <path d="M104 116h192c14 0 22 8 22 22v206c0 16-9 24-24 24H106c-15 0-24-8-24-24V138c0-14 8-22 22-22z" fill="${C.pale}"/><path d="M82 160c40 14 78-10 118 0s78 12 118 0v184c0 16-9 24-24 24H106c-15 0-24-8-24-24z" fill="${C.deep}"/>
    <rect x="122" y="206" width="156" height="104" rx="8" fill="${C.white}"/><path d="M160 262c13-26 27-26 40 0s27 26 40 0" fill="none" stroke="${C.cap}" stroke-width="8" stroke-linecap="round"/><path d="M98 172v164" stroke="${C.shine}" stroke-width="8" stroke-linecap="round" opacity=".7"/>`,
  pump: `${shadow(74)}<path d="M206 118c-2-46 22-70 64-70 34 0 52 20 52 52v14" fill="none" stroke="${C.greyDark}" stroke-width="16" stroke-linecap="round"/><path d="M322 126c10 16 15 24 15 32a15 15 0 0 1-30 0c0-8 5-16 15-32z" fill="${C.deep}"/>
    <path d="M132 178c0-38 30-66 68-66s68 28 68 66v108H132z" fill="${C.white}"/><path d="M132 178c0-38 30-66 68-66 8 0 16 1 24 4-30 9-52 32-52 66v104h-40z" fill="${C.grey}"/><path d="M132 286h136v40c0 24-12 42-28 42h-80c-16 0-28-18-28-42z" fill="${C.cap}"/><path d="M132 286h136v14H132z" fill="${C.capDark}"/>
    <circle cx="212" cy="186" r="24" fill="${C.cap}"/><path d="M212 170c9 12 13 19 13 26a13 13 0 0 1-26 0c0-7 4-14 13-26z" fill="${C.white}"/><circle cx="212" cy="244" r="6" fill="${C.dot}"/>`,
  stand: `${shadow(120, 378)}<g transform="translate(70 0) scale(.65) rotate(180 200 197)">${jar(true)}</g><path d="M104 220h192v34H104z" fill="${C.wood}"/><path d="M104 244h192v10H104z" fill="${C.woodDark}"/>
    <path d="M112 254h24l-10 120h-22zM264 254h24l8 120h-22z" fill="${C.wood}"/><path d="M118 312h164v18H118z" fill="${C.woodDark}"/><path d="M186 254h28v20h-28z" fill="${C.cap}"/><path d="M192 274h16v18h-16z" fill="${C.capDark}"/>`,
  purifier: `${shadow(104)}<path d="M112 34h176c18 0 28 10 28 28v278c0 18-10 28-28 28H112c-18 0-28-10-28-28V62c0-18 10-28 28-28z" fill="${C.white}"/><path d="M84 62c0-18 10-28 28-28h176c18 0 28 10 28 28v62H84z" fill="${C.stone}"/>
    <circle cx="120" cy="80" r="7" fill="${C.dot}"/><path d="M144 80h84" stroke="${C.mid}" stroke-width="8" stroke-linecap="round"/><rect x="112" y="150" width="176" height="128" rx="10" fill="${C.pale}"/><path d="M112 190c29 14 59-12 88 0s59 12 88 0v78c0 6-4 10-10 10H122c-6 0-10-4-10-10z" fill="${C.deep}"/>
    <path d="M128 166v92" stroke="${C.shine}" stroke-width="8" stroke-linecap="round" opacity=".8"/><path d="M184 306h32v22h-32z" fill="${C.cap}"/><path d="M190 328h20v12h-20z" fill="${C.capDark}"/><path d="M84 300v40c0 18 10 28 28 28h24V300z" fill="${C.grey}" opacity=".5"/>`,
  filter: `${shadow(66)}<rect x="146" y="34" width="108" height="26" rx="8" fill="${C.cap}"/><rect x="154" y="60" width="92" height="12" fill="${C.capDark}"/><path d="M146 72h108v262H146z" fill="${C.white}"/>
    ${Array.from({ length: 13 }, (_, i) => `<path d="M146 ${90 + i * 19}l108 -14v7l-108 14z" fill="${C.grey}"/>`).join('')}<path d="M146 72h24v262h-24z" fill="${C.greyDark}" opacity=".25"/><rect x="146" y="334" width="108" height="34" rx="8" fill="${C.cap}"/>`,
  membrane: `${shadow(56)}<path d="M186 26h28v26h-28z" fill="${C.greyDark}"/><rect x="156" y="52" width="88" height="24" rx="6" fill="${C.stone}"/><path d="M160 76h80v250h-80z" fill="${C.white}"/><path d="M160 132h80v118h-80z" fill="${C.cap}"/>
    <path d="M176 200c8-17 16-17 24 0s16 17 24 0" fill="none" stroke="${C.white}" stroke-width="6" stroke-linecap="round"/><path d="M160 76h17v250h-17z" fill="${C.greyDark}" opacity=".3"/><rect x="156" y="326" width="88" height="24" rx="6" fill="${C.stone}"/><path d="M186 350h28v18h-28z" fill="${C.greyDark}"/>`,
} as const;
export type ArtName = keyof typeof ART;
const BY_TYPE: Record<string, ArtName> = { WATER_JAR: 'jar', WATER_BOTTLE: 'bottle', RO_PURIFIER: 'purifier', FILTER: 'filter', SPARE_PART: 'membrane', ACCESSORY: 'pump' };
export const artFor = (productType: string): ArtName => BY_TYPE[productType] ?? 'bottle';
