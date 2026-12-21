// Draws docs/img/scratch-book.svg (light) and docs/img/scratch-book-dark.svg from one layout.
// Run: node scripts/scratch-book.ts
// The handwriting font is a Patrick Hand subset (OFL), carried over from the light SVG on each run.
// The subset has only these glyphs, so handwritten text must keep to them:
//   space ! , - . / : ? @ A C E G P R S T W Y a-i k-p r-y · ‘ ’ …   (no digits, no j q z)
// Monospace text uses the system font and may contain anything.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const lightPath = resolve(root, 'docs/img/scratch-book.svg');
const darkPath = resolve(root, 'docs/img/scratch-book-dark.svg');

const old = readFileSync(lightPath, 'utf8');
const license = /^<!--[\s\S]*?-->\n/.exec(old)?.[0] ?? '';
const font = /url\((data:font\/woff2;base64,[A-Za-z0-9+/=]+)\)/.exec(old)?.[1];
if (!font) throw new Error('no embedded font in docs/img/scratch-book.svg');

const GLYPHS = new Set(" !,-./:?@ACEGPRSTWYabcdefghiklmnoprstuvwxy·‘’…");

type Palette = Record<
  'bg' | 'paper' | 'paperEdge' | 'rule' | 'margin' | 'spiral' | 'note' | 'noteEdge' | 'tape' | 'noteInk' | 'noteMuted'
  | 'ink' | 'ink2' | 'muted' | 'pencil' | 'accent' | 'pink' | 'card' | 'cardEdge' | 'cross' | 'robot' | 'robotSad' | 'robotInk'
  | 'bubble' | 'shadow', string>;

const light: Palette = {
  bg: '#fdf8f0', paper: '#fffdf6', paperEdge: '#d6b98c', rule: '#cfe3f5', margin: '#fca5a5', spiral: '#64748b',
  note: '#fef08a', noteEdge: '#eab308', tape: '#e0f2fe', noteInk: '#1e293b', noteMuted: '#64748b',
  ink: '#1e293b', ink2: '#475569', muted: '#64748b', pencil: '#57534e', accent: '#4f5bd5', pink: '#db2777',
  card: '#ffffff', cardEdge: '#f87171', cross: '#ef4444', robot: '#e0e7ff', robotSad: '#f1f5f9', robotInk: '#334155',
  bubble: '#ffffff', shadow: '#5b3a1a',
};
// Dark: the screenshots' terminal colours (#1e1e1e, #2b2b2b, #e5e5e5, #a8a8a8, link #b1b9f9).
const dark: Palette = {
  bg: '#1e1e1e', paper: '#262626', paperEdge: '#5c4d3a', rule: '#2f3b47', margin: '#7a3a3a', spiral: '#8a8a8a',
  note: '#e9d66b', noteEdge: '#b8a23a', tape: '#9fb8c8', noteInk: '#1e1e1e', noteMuted: '#5c5c5c',
  ink: '#e5e5e5', ink2: '#c4c4c4', muted: '#a8a8a8', pencil: '#b5b0aa', accent: '#b1b9f9', pink: '#f472b6',
  card: '#2b2b2b', cardEdge: '#e06c6c', cross: '#f87171', robot: '#3a4060', robotSad: '#333333', robotInk: '#d4d4d4',
  bubble: '#2b2b2b', shadow: '#000000',
};

function draw(c: Palette): string {
  const hand = (x: number, y: number, text: string, size: number, fill: string, extra = '') => {
    for (const ch of text) if (!GLYPHS.has(ch)) throw new Error(`glyph ${JSON.stringify(ch)} is not in the font subset: ${text}`);
    return `<text x="${x}" y="${y}" class="hand" font-size="${size}" fill="${fill}"${extra}>${text}</text>`;
  };
  const mono = (x: number, y: number, text: string, fill: string) =>
    `<text x="${x}" y="${y}" class="mono" font-size="13" fill="${fill}">${text}</text>`;
  const pencil = (x: number, y: number) => `<use href="#pencil" x="${x}" y="${y}"/>`;
  const arrow = (d: string) => `<path d="${d}" fill="none" stroke="${c.ink2}" stroke-width="1.8" stroke-linecap="round" marker-end="url(#tip)" filter="url(#sketchLine)"/>`;

  const rows: [string, string, string, number][] = [
    ['destination', 'A4H_001_DEVELOPER_EN', c.noteInk, 146],
    ['logged on', 'yes', c.noteInk, 170],
    ['transport', 'none yet', c.noteMuted, 194],
    ['inactive', 'ZCL_FOO.CLAS', c.noteInk, 218],
  ];
  const cards: [string, string[]][] = [
    ['destination', ['guesses the system,', 'or asks every time']],
    ['logged in?', ['finds out when a call', 'fails halfway']],
    ['transport', ['doesn’t know if or where', 'a save is recorded']],
    ['inactive', ['says ‘done’ while it’s', 'still inactive, and exec', 'runs the old code']],
  ];

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 510">
  <defs>
    <filter id="sketch" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="3" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="3"/>
    </filter>
    <filter id="sketchLine" filterUnits="userSpaceOnUse" x="0" y="0" width="1000" height="510">
      <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="3" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="3"/>
    </filter>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="130%">
      <feDropShadow dx="2" dy="4" stdDeviation="4" flood-color="${c.shadow}" flood-opacity="0.2"/>
    </filter>
    <marker id="tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
      <path d="M1,1 L9,5 L1,9" fill="none" stroke="${c.ink2}" stroke-width="1.8" stroke-linecap="round"/>
    </marker>
    <marker id="tipAccent" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
      <path d="M1,1 L9,5 L1,9" fill="none" stroke="${c.accent}" stroke-width="1.8" stroke-linecap="round"/>
    </marker>
    <marker id="tipPink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
      <path d="M1,1 L9,5 L1,9" fill="none" stroke="${c.pink}" stroke-width="1.8" stroke-linecap="round"/>
    </marker>
    <g id="pencil">
      <rect x="0" y="-5" width="30" height="10" rx="1.5" fill="#fbbf24" stroke="#92400e" stroke-width="1"/>
      <rect x="-6" y="-5" width="7" height="10" rx="1.5" fill="#f9a8d4" stroke="#92400e" stroke-width="1"/>
      <path d="M30,-5 L40,0 L30,5 z" fill="#fde7c7" stroke="#92400e" stroke-width="1"/>
      <path d="M37,-1.5 L40,0 L37,1.5 z" fill="#334155"/>
    </g>
    <style>
      @font-face { font-family: 'ScratchHand'; src: url(${font}) format('woff2'); }
      .hand { font-family: 'ScratchHand', 'Chalkboard SE', 'Comic Sans MS', cursive; }
      .mono { font-family: SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', monospace; }
    </style>
  </defs>

  <rect width="1000" height="510" rx="10" fill="${c.bg}"/>

  <!-- title -->
  ${hand(500, 42, 'The session’s scratch book', 26, c.ink, ' text-anchor="middle"')}
  <path d="M372,54 C430,60 500,49 560,57 S620,52 628,55" fill="none" stroke="${c.pink}" stroke-width="3.5" stroke-linecap="round" filter="url(#sketch)"/>

  <!-- notebook -->
  <g filter="url(#shadow)"><rect x="270" y="78" width="400" height="262" rx="10" fill="${c.paper}" stroke="${c.paperEdge}" stroke-width="2" filter="url(#sketch)"/></g>
  <g stroke="${c.rule}" stroke-width="1.2">
    <line x1="270" y1="262" x2="670" y2="262"/><line x1="270" y1="288" x2="670" y2="288"/><line x1="270" y1="314" x2="670" y2="314"/>
  </g>
  <line x1="310" y1="78" x2="310" y2="340" stroke="${c.margin}" stroke-width="1.6"/>
  <g fill="none" stroke="${c.spiral}" stroke-width="2.2" stroke-linecap="round">
    ${[98, 134, 170, 206, 242, 278, 314].map(y => `<path d="M262,${y} q14,-10 18,4"/>`).join('')}
  </g>

  <!-- the page Claude reads -->
  <g transform="rotate(1.2 487 167)">
    <g filter="url(#shadow)"><rect x="325" y="94" width="325" height="146" fill="${c.note}" stroke="${c.noteEdge}" stroke-width="1"/></g>
    <rect x="452" y="84" width="70" height="18" fill="${c.tape}" opacity="0.85" transform="rotate(-4 487 93)"/>
    ${hand(340, 120, 'abapSession · the page Claude reads', 16, c.noteInk)}
    ${rows.map(([label, value, fill, y]) => hand(340, y, label, 14, c.noteInk) + mono(440, y, value, fill)).join('\n    ')}
    <path d="M436,223 L540,221" stroke="${c.pink}" stroke-width="2" stroke-dasharray="1 5" stroke-linecap="round"/>
  </g>

  <!-- margin notes -->
  ${mono(325, 282, 'shown  ZCL_FOO  L1–200', c.pencil)}
  ${mono(325, 308, 'shown  ZIF_BAR  L12–40', c.pencil)}
  ${hand(520, 282, 'margin notes:', 13, c.muted)}
  ${hand(520, 300, 'Claude never reads these', 13, c.muted)}

  <!-- who writes -->
  ${hand(120, 100, 'who writes', 16, c.ink2, ' text-anchor="middle"')}
  <g>
    ${pencil(30, 142)}${hand(80, 147, '/abap-destination', 14, c.ink)}
    ${pencil(30, 190)}${hand(80, 195, 'transport', 14, c.ink)}
    ${pencil(30, 214)}${hand(80, 219, 'Edit · Write', 14, c.ink)}
    ${pencil(30, 278)}${hand(80, 283, 'Read · Grep · @abap:', 14, c.ink)}
    <g transform="translate(30,246) rotate(-12)">
      <rect x="-4" y="-8" width="34" height="16" rx="4" fill="#f9a8d4" stroke="#9d174d" stroke-width="1.2"/>
      <rect x="-4" y="-8" width="11" height="16" rx="3" fill="#93c5fd" stroke="#9d174d" stroke-width="1.2"/>
    </g>
    ${hand(80, 251, 'activate', 14, c.ink)}
  </g>
  ${arrow('M206,142 C260,140 300,142 334,143')}
  ${arrow('M150,190 C230,188 290,190 334,191')}
  ${arrow('M170,214 C240,213 290,214 334,215')}
  ${arrow('M232,278 C270,277 295,277 318,278')}
  <path d="M142,246 C230,248 380,246 452,229" fill="none" stroke="${c.pink}" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="6 5" marker-end="url(#tipPink)" filter="url(#sketchLine)"/>
  ${hand(160, 238, 'rubs it out', 12, c.pink, ' transform="rotate(-4 160 238)"')}

  <!-- Claude -->
  <path d="M656,160 C680,152 700,152 728,156" fill="none" stroke="${c.accent}" stroke-width="2.2" stroke-dasharray="7 5" stroke-linecap="round" marker-end="url(#tipAccent)" filter="url(#sketchLine)"/>
  <g transform="translate(720,92)">
    <line x1="80" y1="8" x2="80" y2="-8" stroke="${c.robotInk}" stroke-width="3"/>
    <circle cx="80" cy="-12" r="6" fill="${c.pink}" stroke="${c.robotInk}" stroke-width="2"/>
    <rect x="28" y="8" width="104" height="84" rx="22" fill="${c.robot}" stroke="${c.robotInk}" stroke-width="3" filter="url(#sketch)"/>
    <circle cx="60" cy="46" r="15" fill="#ffffff" stroke="${c.robotInk}" stroke-width="3"/>
    <circle cx="100" cy="46" r="15" fill="#ffffff" stroke="${c.robotInk}" stroke-width="3"/>
    <line x1="75" y1="46" x2="85" y2="46" stroke="${c.robotInk}" stroke-width="3"/>
    <circle cx="54" cy="48" r="5" fill="#0f172a"/><circle cx="94" cy="48" r="5" fill="#0f172a"/>
    <path d="M66,72 Q80,84 94,72" fill="none" stroke="${c.robotInk}" stroke-width="3" stroke-linecap="round"/>
    ${hand(80, 116, 'Claude', 16, c.ink, ' text-anchor="middle"')}
  </g>
  <g transform="translate(712,232)">
    <path d="M10,12 H70 L84,0 L86,12 H166 a10,10 0 0 1 10,10 V48 a10,10 0 0 1 -10,10 H10 a10,10 0 0 1 -10,-10 V22 a10,10 0 0 1 10,-10 z" fill="${c.bubble}" stroke="${c.robotInk}" stroke-width="2" filter="url(#sketch)"/>
    ${hand(88, 42, 'aha, my git status!', 16, c.ink, ' text-anchor="middle"')}
  </g>
  ${hand(800, 314, 'sent with the first prompt,', 13, c.muted, ' text-anchor="middle"')}
  ${hand(800, 331, 'again only when it changes', 13, c.muted, ' text-anchor="middle"')}

  <!-- without the page -->
  <path d="M30,362 C300,356 700,368 970,360" fill="none" stroke="${c.paperEdge}" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round" opacity="0.7"/>
  ${hand(150, 392, 'Without the page, Claude…', 16, c.ink)}
  <g transform="translate(28,410)">
    <line x1="50" y1="6" x2="50" y2="-6" stroke="${c.robotInk}" stroke-width="2.5"/>
    <circle cx="50" cy="-9" r="5" fill="${c.muted}" stroke="${c.robotInk}" stroke-width="2"/>
    <rect x="14" y="6" width="72" height="58" rx="15" fill="${c.robotSad}" stroke="${c.robotInk}" stroke-width="2.5" filter="url(#sketch)"/>
    <circle cx="36" cy="30" r="5" fill="${c.robotInk}"/><circle cx="64" cy="30" r="5" fill="${c.robotInk}"/>
    <path d="M36,50 q7,-6 14,0 t14,0" fill="none" stroke="${c.robotInk}" stroke-width="2.5" stroke-linecap="round"/>
    ${hand(92, 4, '?', 16, c.pink)}${hand(0, 0, '?', 16, c.pink)}
  </g>
  ${cards.map(([title, lines], i) => {
    const x = 150 + i * 208, tilt = [-1.0, 0.8, -0.6, 1.0][i];
    return `<g transform="rotate(${tilt} ${x + 100} 448)">
    <rect x="${x}" y="404" width="200" height="92" rx="6" fill="${c.card}" stroke="${c.cardEdge}" stroke-width="1.6" stroke-dasharray="7 4" filter="url(#sketch)"/>
    <path d="M${x + 174},414 l11,11 M${x + 185},414 l-11,11" stroke="${c.cross}" stroke-width="2.4" stroke-linecap="round"/>
    ${hand(x + 14, 426, title, 14, c.ink, ' font-weight="700"')}
    ${lines.map((l, j) => hand(x + 14, 448 + j * 18, l, 13, c.ink2)).join('\n    ')}
  </g>`;
  }).join('\n  ')}
</svg>
`;
}

writeFileSync(lightPath, license + draw(light));
writeFileSync(darkPath, license + draw(dark));
console.log('wrote', lightPath, darkPath);
