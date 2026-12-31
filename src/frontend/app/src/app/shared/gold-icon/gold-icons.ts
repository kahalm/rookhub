/** Kreis als Pfad, damit ein Symbol aus genau einem `d` besteht. */
const c = (x: number, y: number, r: number): string => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
/** Leiterbahn-Punkt: Strich der Länge 0, sichtbar allein durch die runden Enden. */
const dot = (x: number, y: number): string => `M${x} ${y}h0`;

export interface GoldIconShape { d: string; dots?: string; }

/**
 * Goldene Linien-Symbole (Leiterbahn-Stil), Raster 128 × 128. Grundlage ist das Iconpack des Users vom 31.12.2026;
 * für 40 px kräftiger und mit weniger Nebenlinien nachgezogen, `puzzle`, `checklist`, `timer`, `pin`, `heart` und `mail` im selben Stil ergänzt.
 * Nur für große Symbole ab 40 px (docs/DESIGN.md 3.5) — kleiner laufen die Linien zu.
 */
export const GOLD_ICONS = {
  analysis: { d: c(52, 52, 30) + 'M74 74L111 111M35 59L46 42L57 59L68 44M8 52H20', dots: dot(8, 52) },
  analytics: { d: 'M10 104H118M20 104V76H40V104M50 104V52H70V104M80 104V27H100V104', dots: dot(10, 104) + dot(118, 104) },
  book: { d: 'M12 28Q38 18 64 36Q90 18 116 28V94Q90 84 64 102Q38 84 12 94ZM64 36V102M8 110H32M120 110H96', dots: dot(8, 110) + dot(120, 110) },
  calendar: { d: 'M30 24H98Q106 24 106 32V98Q106 106 98 106H30Q22 106 22 98V32Q22 24 30 24ZM22 46H106M42 14V32M86 14V32M42 65H46M62 65H66M82 65H86M42 85H46M62 85H66M82 85H86' },
  checklist: { d: 'M14 32L24 42L42 22M14 66L24 76L42 56M14 100L24 110L42 90M58 32H112M58 66H112M58 100H112', dots: dot(114, 32) + dot(114, 66) + dot(114, 100) },
  'cloud-download': { d: 'M42 88H34Q8 88 16 64Q22 46 42 50Q49 28 70 28Q94 28 98 54Q112 57 112 71Q112 88 96 88H86M64 54V108M48 93L64 109L80 93' },
  community: { d: c(64, 39, 14) + c(28, 48, 10) + c(100, 48, 10) + 'M38 98V85Q38 64 64 64Q90 64 90 85V98ZM8 98V86Q8 69 28 69M120 98V86Q120 69 100 69' },
  course: { d: 'M12 42L64 16L116 42L64 68ZM32 54V84Q64 108 96 84V54M116 42V84', dots: dot(116, 88) },
  heart: { d: 'M64 108L22 66Q8 48 20 32Q42 10 64 38Q86 10 108 32Q120 48 106 66Z' },
  mail: { d: 'M20 28H108Q116 28 116 36V92Q116 100 108 100H20Q12 100 12 92V36Q12 28 20 28ZM14 34L64 72L114 34' },
  pin: { d: 'M44 14H84M50 14V50L34 70H94L78 50V14M64 70V114', dots: dot(64, 114) },
  play: { d: 'M43 20L103 64L43 108ZM8 42H26M8 86H26', dots: dot(8, 42) + dot(8, 86) },
  puzzle: { d: 'M18 44H42Q36 18 54 18Q72 18 66 44H92V68Q116 62 116 79Q116 96 92 90V112H18V90Q40 96 40 79Q40 62 18 68Z' },
  rook: { d: 'M36 14H50V24H57V14H71V24H78V14H92V38H36ZM46 38L42 84H86L82 38M42 84L30 110H98L86 84M8 52H24M8 78H20M120 52H104M120 78H108', dots: dot(8, 52) + dot(8, 78) + dot(120, 52) + dot(120, 78) },
  sync: { d: 'M23 54A42 42 0 0 1 99 38L108 48M108 22V48H82M105 74A42 42 0 0 1 29 90L20 80M20 106V80H46' },
  target: { d: c(64, 64, 38) + c(64, 64, 18) + 'M64 8V26M64 102V120M8 64H26M102 64H120', dots: dot(64, 64) },
  timer: { d: c(64, 72, 42) + 'M64 72V48M52 12H76M64 12V30M98 34L106 26', dots: dot(64, 72) },
  trophy: { d: 'M38 16H90V52Q90 76 64 80Q38 76 38 52ZM38 28H20V40Q20 58 42 60M90 28H108V40Q108 58 86 60M64 80V108M42 110H86' },
  verified: { d: 'M64 12L104 27V59Q104 92 64 114Q24 92 24 59V27ZM44 62L58 77L86 47M8 44H24M104 44H120M8 80H28M100 80H120', dots: dot(8, 44) + dot(120, 44) + dot(8, 80) + dot(120, 80) },
} as const satisfies Record<string, GoldIconShape>;

export type GoldIconName = keyof typeof GOLD_ICONS;
