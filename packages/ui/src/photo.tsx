import type { StaticImageData } from 'next/image';
import care from './photos/care.webp';
import glass from './photos/glass.webp';
import hero from './photos/hero.webp';
import plant from './photos/plant.webp';
import route from './photos/route.webp';
import street from './photos/street.webp';
import { cx } from './format';

interface Credit { by: string; licence: string; source: string }
/** Photographs used by the apps. The licences ask for a name and a link, so every photo is shown with its credit. Details: docs/photo-credits.md */
export const PHOTOS = {
  hero: { file: hero, alt: 'A yellow van in Chennai loaded with 20 litre water jars', by: 'floriamo urs', licence: 'CC BY-SA 2.0', source: 'https://commons.wikimedia.org/wiki/File:India_Chennai_S4200050_(16576052455).jpg' },
  care: { file: care, alt: 'A technician beside a small water treatment unit', by: 'Watercareservice', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:RO_Plant.jpg' },
  plant: { file: plant, alt: 'Steel tank, pumps and filters of a water plant', by: 'Mas mufti', licence: 'CC BY-SA 3.0', source: 'https://commons.wikimedia.org/wiki/File:Reverse_Osmosis_System.jpg' },
  route: { file: route, alt: 'A trolley stacked high with packs of bottled water', by: 'Manukrishnan80', licence: 'CC BY-SA 3.0', source: 'https://commons.wikimedia.org/wiki/File:Mumbai_CST_Railway_station_(99711).jpg' },
  street: { file: street, alt: 'Motorbikes and auto rickshaws in a shaded Chennai street', by: 'Vinayaraj', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Street_views_in_Chennai_2K22TNKAN_(54).jpg' },
  glass: { file: glass, alt: 'Water poured into a glass', by: 'LeoNado10', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:The_Water.JPG' }
} satisfies Record<string, { file: StaticImageData; alt: string } & Credit>;
/** Photos of the demo catalogue. They are uploaded like the photos of any seller and credited on the page /photos of the shop. */
export const PRODUCT_PHOTOS: ({ use: string } & Credit)[] = [
  { use: '20 litre jars', by: 'Kskhh', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Clickon_Water_Dispenser.jpg' },
  { use: 'Bottle, 750 ml and 1 litre', by: 'Alabama Extension', licence: 'CC0', source: 'https://commons.wikimedia.org/wiki/File:Water_Bottle_(51308317077).jpg' },
  { use: 'Bottle, up to 500 ml', by: '999real', licence: 'CC0', source: 'https://commons.wikimedia.org/wiki/File:Blue_Waters_bottle_no_label.jpg' },
  { use: 'Bottle, 2 litre', by: 'Joemaari', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Ecoglass_bottle.jpg' },
  { use: 'Packs of bottles', by: 'Juandev', licence: 'CC BY-SA 3.0', source: 'https://commons.wikimedia.org/wiki/File:Voda_zmrzl%C3%A1_na_p%C5%99esk%C3%A1%C4%8Dku_(001).jpg' },
  { use: 'Purifiers', by: 'Kingfish101', licence: 'CC BY-SA 3.0', source: 'https://commons.wikimedia.org/wiki/File:Rodi.jpg' },
  { use: 'Filters', by: 'Cschirp', licence: 'CC BY-SA 3.0', source: 'https://commons.wikimedia.org/wiki/File:Wasserfilter_mit_Aktivkohle-Filterpatrone.JPG' },
  { use: 'Membranes', by: 'Peter in s', licence: 'Public domain', source: 'https://commons.wikimedia.org/wiki/File:Wickelmodule_f%C3%BCr_die_RO.JPG' },
  { use: 'Filter jugs', by: 'Smial', licence: 'CC BY-SA 2.0 de', source: 'https://commons.wikimedia.org/wiki/File:Haushalts-Wasserfilter.jpg' },
  { use: 'Dispensers for jars', by: 'Ismael Olea', licence: 'CC BY 4.0', source: 'https://commons.wikimedia.org/wiki/File:LibreOffice_Conference_2019,_by_Ismael_Olea_054.jpg' },
  { use: 'Dispenser with the jar inside', by: 'Home appliance247', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Bottom_load_water_dispenser.jpg' },
  { use: 'Reusable bottle', by: 'GapHooH', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:WORK_C.jpg' },
  { use: 'Insulated bottle', by: 'Mukesh721', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Water_bottle_(13779).jpg' },
];
export type PhotoName = keyof typeof PHOTOS;

export const PhotoCredit = ({ name, className }: { name: PhotoName; className?: string }) => { const p = PHOTOS[name]; return <a href={p.source} target="_blank" rel="noreferrer" className={cx('text-[.8125rem] no-underline hover:underline', className)}>Photo: {p.by}, {p.licence}</a>; };
export const Photo = ({ name, className, eager }: { name: PhotoName; className?: string; eager?: boolean }) => { const p = PHOTOS[name]; return <img src={p.file.src} width={p.file.width} height={p.file.height} alt={p.alt} loading={eager ? 'eager' : 'lazy'} decoding="async" className={cx('object-cover', className)} />; };
