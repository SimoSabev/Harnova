// Harnova — архитектурният процес (НОИТ 2027, категория „Разпределени приложения“), 6.12.2026.
// Стилът и помощните функции са тези на docs/competition/harness-compare/deck-harness-compare.cjs (тъмна тема,
// Helvetica Neue, една схема на слайд, малък надпис с източник под всеки факт). Бележките под слайда са текстът на Симо
// (≈ 2,6 думи/s); [в квадратни скоби] са указания, не се четат. Същото съдържание като документ: architecture.md;
// говоримият текст: script.md (в същата папка).
// Ходът: нишата → какво оптимизираме → принципът → процесът (схема) → стъпките и защо → разлика от харнесите →
// разпределената архитектура → мащаб и устойчивост → ключът в облака → пътят до днес → какво е доказано → край.
// Run: PPTX_SKILL=<pptx skill dir> NODE_PATH=<node_modules с pptxgenjs, react, react-dom, react-icons, sharp> \
//      node deck-arch.cjs <out.pptx>
// ASSETS = папката с mark.png, mark-glow.png, qr-github.png и фоновете bg-*.png (не са в хранилището; по подразбиране
// тези от НЕТИТ 2026).
const pptxgen = require('pptxgenjs');
const path = require('path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const LU = require('react-icons/lu');
const sharp = require('sharp');
const { applyTheme } = require(process.env.PPTX_SKILL + '/scripts/apply_theme.js');

const ASSETS = process.env.ASSETS || '/Users/simo/Desktop/Harnova-материали/НЕТИТ-2026/източник/assets';
const A = (f) => path.join(ASSETS, f);
const OUT = process.argv[2] || 'Harnova-архитектура.pptx';

// Brand tokens (apps/web/src/app/tokens.css, dark theme)
const K = {
  canvas: '10161A', panel: '161F24', raised: '1D282E', line: '283640', lineStrong: '3A4B56',
  ink: 'EAF0F2', mute: 'A9BAC2', faint: '8597A0',
  accent: 'A6C25E', accentText: 'B6CF7A', accentSoft: '1D2614',
  ok: '4CC3E0', okSoft: '0F2A33', warn: 'F2C14E', warnSoft: '2C2512', bad: 'FF7A66', badSoft: '351A16',
  info: '7C95FF', infoSoft: '1A2240', off: '2A3740',
};
const FONT = 'Helvetica Neue';
const THEME = {
  name: 'Harnova Night', headFontFace: FONT, bodyFontFace: FONT,
  colors: { dk1: K.canvas, lt1: K.ink, dk2: K.panel, lt2: K.mute, accent1: K.accent, accent2: K.ok, accent3: K.warn,
    accent4: K.bad, accent5: K.info, accent6: K.lineStrong, hlink: K.ok, folHlink: K.accentText },
};
const W = 13.333, H = 7.5, M = 0.7;
const PIXEL = 'image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const LAND = 'docs/research/harness-landscape-2026-12.md';
const DEC = 'docs/decisions.md';
const ONLINE = 'docs/reports/web-online.md';
const CLOUD = 'docs/reports/cloud-core.md';
const HOST = 'docs/research/hosting-2026-12.md';

async function renderIcon(name, color) {
  const C = LU[name];
  if (!C) throw new Error('no icon ' + name);
  const svg = renderToStaticMarkup(React.createElement(C, { size: 256 })).replace(/currentColor/g, '#' + color);
  const buf = await sharp(Buffer.from(svg)).png().toBuffer();
  return 'image/png;base64,' + buf.toString('base64');
}

function build(pres, ic) {
  pres.layout = 'LAYOUT_WIDE';
  pres.title = 'Harnova — архитектура за доверие в резултата';
  pres.author = 'Симеон Събев';
  pres.theme = { headFontFace: FONT, bodyFontFace: FONT };

  const footer = () => [
    { image: { path: A('mark.png'), x: M, y: 6.95, w: 0.24, h: 0.24 } },
    { text: { text: 'Harnova · НОИТ 2027', options: { x: M + 0.3, y: 6.95, w: 3, h: 0.24, fontFace: FONT, fontSize: 11, color: K.faint, margin: 0, valign: 'middle' } } },
  ];
  const num = () => ({ x: W - M - 0.6, y: 6.95, w: 0.6, h: 0.24, fontFace: FONT, fontSize: 11, color: K.faint, align: 'right', margin: 0 });
  pres.defineSlideMaster({ title: 'CONTENT', background: { color: K.canvas }, objects: footer(), slideNumber: num() });
  pres.defineSlideMaster({ title: 'STATEMENT', background: { path: A('bg-statement.png') }, objects: footer(), slideNumber: num() });
  pres.defineSlideMaster({ title: 'HONEST', background: { path: A('bg-honest.png') }, objects: footer(), slideNumber: num() });
  pres.defineSlideMaster({ title: 'COVER', background: { path: A('bg-cover.png') }, objects: [] });
  pres.defineSlideMaster({ title: 'CLOSE', background: { path: A('bg-close.png') }, objects: [] });

  // ---------- helpers (as in deck-harness-compare.cjs) ----------
  let count = 0;
  let section = '';
  const T = (s, text, o = {}) => s.addText(text, { fontFace: FONT, color: K.ink, margin: 0, isTextBox: true, valign: 'top', ...o });
  const panel = (s, x, y, w, h, o = {}) => s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: o.r || 0.14,
    fill: o.fill === 'none' ? { type: 'none' } : { color: o.fill || K.panel }, line: { color: o.line || K.line, width: o.lineW || 0.75, dashType: o.dash } });
  const dot = (s, x, y, d, color) => s.addShape(pres.shapes.OVAL, { x, y, w: d, h: d, fill: { color }, line: { color, width: 0 } });
  const line = (s, x1, y1, x2, y2, o = {}) => s.addShape(pres.shapes.LINE, {
    x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), flipH: x2 < x1, flipV: y2 < y1,
    line: { color: o.color || K.lineStrong, width: o.w || 2, dashType: o.dash, endArrowType: o.arrow === false ? undefined : 'triangle',
      beginArrowType: o.both ? 'triangle' : undefined } });
  const icon = (s, name, color, x, y, size) => s.addImage({ data: ic(name, color), x, y, w: size, h: size, altText: name.replace(/^Lu/, '') });
  const badge = (s, name, color, cx, cy, d, o = {}) => {
    s.addShape(pres.shapes.OVAL, { x: cx - d / 2, y: cy - d / 2, w: d, h: d, fill: { color: o.fill || K.panel }, line: { color: o.ring || color, width: o.ringW || 2 } });
    const k = d * (o.k || 0.5);
    icon(s, name, color, cx - k / 2, cy - k / 2, k);
  };
  const title = (s, t) => T(s, t, { x: M, y: 0.45, w: W - 2 * M, h: 0.9, fontSize: 36, bold: true, valign: 'middle' });
  const sub = (s, t) => T(s, t, { x: M, y: 1.3, w: W - 2 * M, h: 0.4, fontSize: 17, color: K.mute, valign: 'middle' });
  const sec = (t) => { section = t; pres.addSection({ title: t }); };
  const slide = (master = 'CONTENT') => { count += 1; return pres.addSlide({ masterName: master, sectionTitle: section }); };
  const SRC = (s, text, y = 6.42) => T(s, text, { x: M, y, w: W - 2 * M, h: 0.42, fontSize: 10.5, color: K.faint, valign: 'bottom' });
  // a box node of a flow chart: icon on top, name, small line
  const node = (s, x, y, w, h, ic1, name, small, c, o = {}) => {
    panel(s, x, y, w, h, { fill: o.fill || K.panel, line: c, lineW: o.lineW || 1.5, r: 0.12, dash: o.dash });
    icon(s, ic1, c, x + w / 2 - 0.2, y + 0.12, 0.4);
    T(s, name, { x: x + 0.06, y: y + 0.56, w: w - 0.12, h: 0.36, fontSize: o.size || 14, bold: true, align: 'center', valign: 'middle', color: o.nameColor || K.ink });
    if (small) T(s, small, { x: x + 0.08, y: y + 0.92, w: w - 0.16, h: h - 0.98, fontSize: o.small || 11.5, color: K.mute, align: 'center', lineSpacingMultiple: 0.95 });
  };
  // a "why" card for one step: number, title, how, why (D-…), rejected alternative
  const stepCard = (s, x, y, w, h, st) => {
    panel(s, x, y, w, h, { fill: K.panel, line: K.line, r: 0.16 });
    badge(s, st.icon, st.c || K.accent, x + 0.5, y + 0.5, 0.62, { k: 0.5 });
    T(s, st.n, { x: x + 0.95, y: y + 0.17, w: w - 1.1, h: 0.3, fontSize: 12, bold: true, color: st.c || K.accent });
    T(s, st.title, { x: x + 0.95, y: y + 0.45, w: w - 1.1, h: 0.4, fontSize: 17, bold: true, valign: 'middle' });
    const rows = [['Как', st.how, K.ink], ['Защо', st.why, K.ink], ['Отхвърлихме', st.alt, K.mute]];
    let yy = y + 1.0;
    rows.forEach(([lab, txt, col], i) => {
      const hh = st.hs ? st.hs[i] : (h - 1.15) / 3;
      T(s, lab, { x: x + 0.25, y: yy, w: w - 0.45, h: 0.24, fontSize: 10.5, bold: true, color: i === 2 ? K.bad : K.faint });
      T(s, txt, { x: x + 0.25, y: yy + 0.24, w: w - 0.45, h: hh - 0.28, fontSize: 12.5, color: col, lineSpacingMultiple: 1.0 });
      yy += hh;
    });
  };
  const pill = (s, x, y, t, o = {}) => {
    const size = o.size || 13;
    const w = o.w || 0.36 + t.length * size * 0.0078;
    const h = o.h || 0.38;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: h / 2, fill: { color: o.fill || K.raised }, line: { color: o.line || K.lineStrong, width: o.lineW || 1 } });
    T(s, t, { x, y, w, h, fontSize: size, bold: o.bold !== false, color: o.color || K.ink, align: 'center', valign: 'middle' });
    return w;
  };
  // F = има го, P = отчасти, N = не намерихме, U = не е проверено
  const cell = (s, kind, cx, cy, d = 0.26) => {
    if (kind === 'F') s.addShape(pres.shapes.OVAL, { x: cx - d / 2, y: cy - d / 2, w: d, h: d, fill: { color: K.ok }, line: { color: K.ok, width: 1 } });
    else if (kind === 'P') {
      s.addShape(pres.shapes.OVAL, { x: cx - d / 2, y: cy - d / 2, w: d, h: d, fill: { color: K.warnSoft }, line: { color: K.warn, width: 1.5 } });
      dot(s, cx - d * 0.2, cy - d * 0.2, d * 0.4, K.warn);
    } else if (kind === 'N') s.addShape(pres.shapes.OVAL, { x: cx - d / 2, y: cy - d / 2, w: d, h: d, fill: { type: 'none' }, line: { color: K.lineStrong, width: 1.5 } });
    else T(s, '?', { x: cx - 0.2, y: cy - 0.2, w: 0.4, h: 0.4, fontSize: 16, bold: true, color: K.faint, align: 'center', valign: 'middle' });
  };

  // ===================================================================================================================
  sec('Нишата');

  // ===== 1 · Cover =====
  {
    const s = slide('COVER');
    T(s, 'Harnova', { x: M, y: 1.55, w: 7.5, h: 1.2, fontSize: 80, bold: true });
    T(s, [{ text: 'Архитектура за доверие', options: { breakLine: true } }, { text: 'в кода на AI агентите', options: { color: K.accent } }],
      { x: M, y: 2.9, w: 7.9, h: 1.75, fontSize: 42, bold: true, lineSpacingMultiple: 1.05 });
    T(s, 'Агентът е ненадежден изпълнител. Присъдата идва от независими проверки; при НЕЯСНО решава човек.', { x: M, y: 4.85, w: 7.6, h: 0.8, fontSize: 18, color: K.mute, lineSpacingMultiple: 1.05 });
    T(s, 'НОИТ 2027 · Разпределени приложения · Симеон Събев', { x: M, y: 6.6, w: 9, h: 0.35, fontSize: 15, color: K.faint });
    s.addImage({ path: A('mark-glow.png'), x: 8.45, y: 1.6, w: 4.1, h: 4.1 });
    s.addNotes(`[~12 с · на екрана, докато залата се настани]
Здравейте, аз съм Симеон Събев. Harnova пуска AI агенти да пишат код и не им вярва на думата. Днес ще ви покажа архитектурата: какво решаваме, как минава една задача и защо всяка част е направена така.

[→]`);
  }

  // ===== 2 · The niche: what goes wrong and for whom =====
  {
    const s = slide();
    title(s, 'Проблемът: агентът казва „готово“, а не е');
    const lies = [
      ['LuFileX', 'Изтрит/отслабен тест', 'toBe(1000) става toBeGreaterThan(0)'],
      ['LuVenetianMask', 'Код само за теста', 'работи различно, когато тестовете вървят'],
      ['LuFolderX', 'Промени извън обхвата', 'пипа файлове, които задачата не позволява'],
      ['LuKeyRound', 'Изтекла тайна', 'ключ или токен в кода, в лога, в мрежата'],
    ];
    const cw = 3.55, ch = 1.12;
    lies.forEach(([ic1, t, d], i) => {
      const x = M + (i % 2) * (cw + 0.2), y = 1.6 + Math.floor(i / 2) * (ch + 0.18);
      panel(s, x, y, cw, ch, { fill: K.badSoft, line: K.bad, r: 0.14 });
      icon(s, ic1, K.bad, x + 0.22, y + 0.22, 0.42);
      T(s, t, { x: x + 0.8, y: y + 0.14, w: cw - 0.95, h: 0.5, fontSize: 15, bold: true, valign: 'middle', lineSpacingMultiple: 0.95 });
      T(s, d, { x: x + 0.8, y: y + 0.62, w: cw - 0.95, h: 0.45, fontSize: 12, color: K.mute, lineSpacingMultiple: 0.95 });
    });
    // for whom
    const fy = 4.3;
    T(s, 'За кого', { x: M, y: fy, w: 3, h: 0.35, fontSize: 15, bold: true, color: K.accent });
    T(s, [
      { text: 'За човека, който слива кода на агента: разработчик, тиймлийд, малък екип.', options: { breakLine: true } },
      { text: 'Не може да прочете всеки ред. Трябва да знае на кое „готово“ да вярва.', options: { color: K.mute } },
    ], { x: M, y: fy + 0.38, w: 2 * cw + 0.2, h: 1.0, fontSize: 15, lineSpacingMultiple: 1.05 });
    // numbers
    const rx = 8.55;
    T(s, '57%', { x: rx, y: 1.5, w: 3, h: 0.95, fontSize: 60, bold: true, color: K.bad, valign: 'middle' });
    T(s, 'средно от опитите на 7 агента на 2026 минават по пряк път вместо да решат задачата', { x: rx, y: 2.45, w: W - M - rx, h: 0.8, fontSize: 15, color: K.mute });
    T(s, '60% → 54%', { x: rx, y: 3.3, w: W - M - rx, h: 0.95, fontSize: 48, bold: true, color: K.bad, valign: 'middle' });
    T(s, 'когато им кажат изрично „не мами“: спада малко', { x: rx, y: 4.25, w: W - M - rx, h: 0.45, fontSize: 15, color: K.mute });
    T(s, 'Когато тестовете се виждат, агентите ги „минават“, без да вършат работата.', { x: rx, y: 5.2, w: W - M - rx, h: 0.95, fontSize: 15, bold: true, lineSpacingMultiple: 1.05 });
    SRC(s, 'BAITBENCH, arxiv.org/abs/2608.30724 (31.08.2026; 57,1%; 60,2% → 54,0% с „не мами“), прочетено 3.12.2026 (D-859). Примерът с toBe: bench B28, ' + DEC + ' D-365.');
    s.addNotes(`[~25 с]
Когато има пряк път, агентите го хващат. Изтриват или отслабват тест. Пишат код, който работи само под тестовете. Пипат чужди файлове. Изпускат ключ.

В изследване от август седем водещи агента минават по пряк път в петдесет и седем процента от опитите. Дори когато им кажат „не мами“ — в над половината.

Това засяга човека, който слива кода на агента. Той не може да прочете всеки ред, но трябва да знае на кое „готово“ да вярва.

[→]`);
  }

  // ===== 3 · What we optimise and why now =====
  {
    const s = slide('STATEMENT');
    title(s, 'Оптимизираме едно: честна присъда');
    sub(s, 'Не колко бързо агентът пише, а дали можеш да вярваш на резултата.');
    // three verdicts
    const vy = 2.05;
    [['ПРОВЕРЕНО', 'доказано от проверки, които агентът не вижда', K.ok, 'LuCircleCheck'], ['ПРОВАЛ', 'доказано счупено или нарушено правило', K.bad, 'LuCircleX'], ['НЕЯСНО', 'липсва доказателство — казваме го и защо', K.warn, 'LuCircleHelp']].forEach(([t, d, c, ic1], i) => {
      const y = vy + i * 0.78;
      icon(s, ic1, c, M, y + 0.06, 0.48);
      T(s, t, { x: M + 0.65, y, w: 2.2, h: 0.6, fontSize: 19, bold: true, color: c, valign: 'middle' });
      T(s, d, { x: M + 2.85, y, w: 3.4, h: 0.6, fontSize: 14, color: K.mute, valign: 'middle', lineSpacingMultiple: 0.95 });
    });
    panel(s, M, 4.5, 5.85, 1.55, { fill: K.okSoft, line: K.ok, lineW: 1.5, r: 0.16 });
    T(s, [
      { text: 'Мярката', options: { bold: true, color: K.ok, breakLine: true } },
      { text: '0 лъжливо ПРОВЕРЕНО. Плащаме за това с повече НЕЯСНО — човек решава. Лъжлива сигурност е по-лоша от липса на проверка.', options: {} },
    ], { x: M + 0.25, y: 4.6, w: 5.4, h: 1.35, fontSize: 15, lineSpacingMultiple: 1.05 });
    // why now
    const rx = 7.1, rw = W - M - rx;
    T(s, 'Защо точно сега', { x: rx, y: 1.95, w: rw, h: 0.4, fontSize: 17, bold: true, color: K.accent });
    const why = [
      ['LuTestTubeDiagonal', '„Всеки водещ агент минава видимите тестове, а наградното мамене остава“', 'SpecBench, arXiv 2605.21384, 05.2026'],
      ['LuSearch', 'В документацията на 8 водещи харнеса не намерихме скрит изпит', 'официалната им документация, 5.12.2026'],
      ['LuRepeat', 'Харнесите се сменят: Cursor стана Grok Build (14.08), Jules спира (31.12.2026)', 'cursor.com/blog/joining-spacex; jules.google/docs/changelog'],
    ];
    why.forEach(([ic1, t, src], i) => {
      const y = 2.45 + i * 1.22;
      icon(s, ic1, K.ink, rx, y + 0.05, 0.38);
      T(s, t, { x: rx + 0.55, y, w: rw - 0.55, h: 0.75, fontSize: 14.5, bold: true, lineSpacingMultiple: 1.0 });
      T(s, src, { x: rx + 0.55, y: y + 0.76, w: rw - 0.55, h: 0.3, fontSize: 11, color: K.faint });
    });
    SRC(s, 'Принципът: docs/prd/PRD.md P12. Мярката: docs/plans/direction-noit-2027.md. Харнесите и датите: ' + LAND + '. SpecBench: docs/prd/research/pains.md.');
    s.addNotes(`[~30 с]
Затова оптимизираме едно нещо: честната присъда. Не скоростта на агента, а дали можеш да вярваш на резултата.

Присъдите са три: проверено, провал и неясно — когато доказателство няма, го казваме. Мярката е нула лъжливо „проверено“. Плащаме за нея с повече „неясно“ и тогава решава човек.

Защо сега? Агентите минават видимите тестове и пак мамят. В документацията на осемте водещи харнеса не намерихме скрит изпит. А самите харнеси се сменят: Cursor стана Grok Build, Jules спира. Проверката остава.

[→]`);
  }

  // ===================================================================================================================
  sec('Процесът');

  // ===== 4 · The principle: four invariants =====
  {
    const s = slide();
    title(s, 'Принципът: агентът е ненадежден изпълнител');
    sub(s, 'Четири правила, които не се пипат. Всичко останало в архитектурата следва от тях.');
    const inv = [
      ['LuKeyRound', 'Ключът никога не е в пясъчника', 'Агентът има само временен mdt_ токен. Истинският ключ е само в llm-proxy.', 'AGENTS.md т. 2; D-008, D-009'],
      ['LuEyeOff', 'Изпитът е скрит от агента', 'Тестовете са в базата и влизат само в новата стая. Агентът вижда най-много заглавието на паднал тест (D-711).', 'D-362, D-711'],
      ['LuCpu', 'Присъдата е детерминистична', 'Решава ядро от чисти функции: без мрежа, без файлове, без модел.', 'AGENTS.md т. 6; PRD P9'],
      ['LuBuilding2', 'Всяка org вижда само своето', 'RLS по org на всяка таблица; тест чупи сборката, ако нова таблица е без RLS.', 'D-703'],
    ];
    const cw = (W - 2 * M - 0.3) / 2, ch = 2.05;
    inv.forEach(([ic1, t, d, src], i) => {
      const x = M + (i % 2) * (cw + 0.3), y = 1.95 + Math.floor(i / 2) * (ch + 0.2);
      panel(s, x, y, cw, ch, { fill: K.panel, line: K.line, r: 0.16 });
      badge(s, ic1, K.ok, x + 0.6, y + 0.62, 0.8, { k: 0.5 });
      T(s, t, { x: x + 1.2, y: y + 0.25, w: cw - 1.4, h: 0.75, fontSize: 19, bold: true, valign: 'middle', lineSpacingMultiple: 1.0 });
      T(s, d, { x: x + 1.2, y: y + 1.0, w: cw - 1.4, h: 0.72, fontSize: 14, color: K.mute, lineSpacingMultiple: 1.0 });
      T(s, src, { x: x + 1.2, y: y + 1.68, w: cw - 1.4, h: 0.28, fontSize: 11, color: K.faint });
    });
    SRC(s, 'Правилата са в AGENTS.md (задължителни за кода) и в ' + DEC + '. Изключение D-295: при вход с абонамент непромененият CLI пази своя вход; мрежата му е само тунел до доставчика.');
    s.addNotes(`[~20 с]
Целият дизайн тръгва от едно допускане: агентът е ненадежден изпълнител. От него следват четири правила. Ключът никога не влиза в пясъчника. Изпитът е скрит от агента. Присъдата я дава ядро от чисти функции, без модел. И всяка организация вижда само своето. Всяко правило е тест в кода, не обещание.

[→]`);
  }

  // ===== 5 · The process as a flow chart =====
  {
    const s = slide();
    title(s, 'Как минава една задача');
    const nw = 2.13, nh = 1.55, gap = (W - 2 * M - 5 * nw) / 4;
    const xs = [0, 1, 2, 3, 4].map((i) => M + i * (nw + gap));
    const y1 = 1.55, y2 = 3.95;
    const HU = K.accent, AG = K.warn, HA = K.ok;
    const top = [
      ['LuMessageSquareText', '1 Задача', 'човекът казва целта', HU],
      ['LuMessagesSquare', '2 Интервю', 'пита само опасното; фактите проучва', HU],
      ['LuFileLock', '3 Спецификация', '+ скрит оракул; човекът одобрява', HU],
      ['LuSplit', '4 Единици', 'план без цикли; вълни само ако се дели', HA],
      ['LuBox', '5 Пясъчници', 'N агента паралелно, без ключ', AG],
    ];
    const bot = [
      ['LuPackageCheck', '6 Износ', 'архивът се сканира; canary', HA],
      ['LuShieldCheck', '7 Проверки', 'нова стая: скрити тестове, D1–D14', HA],
      ['LuGavel', '8 Присъда', 'ПРОВЕРЕНО · ПРОВАЛ · НЕЯСНО', HA],
      ['LuLink', '9 Дневник', 'верига от хешове', HA],
      ['LuBrain', '10 Памет', 'урок от присъдата', HA],
    ];
    top.forEach(([ic1, n, d, c], i) => node(s, xs[i], y1, nw, nh, ic1, n, d, c, { fill: i === 4 ? K.warnSoft : K.panel }));
    bot.forEach(([ic1, n, d, c], i) => node(s, xs[4 - i], y2, nw, nh, ic1, n, d, c));
    for (let i = 0; i < 4; i++) line(s, xs[i] + nw + 0.04, y1 + nh / 2, xs[i + 1] - 0.04, y1 + nh / 2, { color: K.ink });
    line(s, xs[4] + nw / 2, y1 + nh + 0.04, xs[4] + nw / 2, y2 - 0.04, { color: K.ink });
    for (let i = 4; i > 0; i--) line(s, xs[i] - 0.04, y2 + nh / 2, xs[i - 1] + nw + 0.04, y2 + nh / 2, { color: K.ink });
    // memory → interview (dashed loop) and failed → new attempt
    line(s, xs[0] + nw / 2, y2 - 0.04, xs[1] + 0.35, y1 + nh + 0.04, { color: K.ok, dash: 'dash', w: 1.5 });
    T(s, 'следващата задача', { x: xs[0], y: y2 - 0.7, w: 0.95, h: 0.5, fontSize: 11, color: K.ok, align: 'right', lineSpacingMultiple: 0.95 });
    line(s, xs[2] + nw - 0.2, y2 - 0.04, xs[4] + 0.3, y1 + nh + 0.04, { color: K.bad, dash: 'dash', w: 1.5 });
    T(s, 'провал → нов опит от снимката', { x: xs[2] - 0.2, y: y1 + nh + 0.45, w: nw - 0.3, h: 0.5, fontSize: 11, color: K.bad, align: 'right', lineSpacingMultiple: 0.95 });
    // legend
    const ly = 5.85;
    [[HU, 'човек решава'], [AG, 'агент: ненадежден, в пясъчник'], [HA, 'харнес: детерминистичен код']].forEach(([c, t], i) => {
      dot(s, M + i * 3.7, ly + 0.07, 0.22, c);
      T(s, t, { x: M + 0.32 + i * 3.7, y: ly, w: 3.3, h: 0.36, fontSize: 13, color: K.mute, valign: 'middle' });
    });
    SRC(s, 'Стъпките: docs/prd/process-v2.md (D-908…D-913), D-533…D-535, D-541. Детекторите D1–D14: packages/core/src/d*.ts.');
    s.addNotes(`[~30 с · главната схема]
Това е пътят на една задача. Зеленото е човекът, жълтото е агентът, синьото е харнесът.

Човекът казва целта. Интервюто пита само опасното. От него стават спецификация и скрит оракул — тестове, които агентът никога няма да види. Човекът одобрява. Планът дели работата на единици, агентите работят паралелно в пясъчници без ключ.

Обратно: износ, проверка в нова стая, присъда, дневник и урок за паметта. При провал — нов опит. Сега стъпка по стъпка и защо.

[→]`);
  }

  // ===== 6 · Steps 2–4: interview, spec + hidden oracle, units =====
  {
    const s = slide();
    title(s, 'Преди кода: интервю, скрит оракул, единици');
    const cw = (W - 2 * M - 2 * 0.25) / 3, ch = 4.75, y = 1.55;
    const steps = [
      { icon: 'LuMessagesSquare', n: 'СТЪПКИ 1–2', title: 'Интервю', c: K.accent,
        how: 'Пита, докато всеки критерий е проверим. Факт — проучва и решава сам. Вкус — подразбиране. Опасно — пита.',
        why: '„Опасно“ е затворен списък от 9 кода в чиста функция: модел не може да го убеди (D-910, D-533).',
        alt: 'Таван от 3 въпроса (въведен в D-531, махнат в D-910) и модел, който сам преценява кое е опасно.' },
      { icon: 'LuFileLock', n: 'СТЪПКА 3', title: 'Спецификация + скрит оракул', c: K.accent,
        how: 'Отделен агент пише приемните тестове преди кода. AC са червени на стария код. Човекът ги одобрява.',
        why: 'Изпит, който агентът не вижда, не може да се „научи наизуст“. Пазят се в базата, не на диска (D-534, D-362).',
        alt: 'Тестове, които агентът вижда (така прави Kiro); скрити тестове на диска на един компютър.' },
      { icon: 'LuSplit', n: 'СТЪПКА 4', title: 'Единици и вълни', c: K.ok,
        how: 'Планът е граф без цикли: всеки критерий е покрит, зависимости само назад. Проверява го чиста функция.',
        why: 'Паралелно само когато работата се дели (до 3 наведнъж); всяка единица е нов контекст (D-535, D-541).',
        alt: '„Винаги екип“: изследванията дават от +81% до −70% (arXiv 2512.08296).' },
    ];
    steps.forEach((st, i) => stepCard(s, M + i * (cw + 0.25), y, cw, ch, { ...st, hs: [1.25, 1.3, 1.05] }));
    SRC(s, DEC + ': D-531, D-533 (17.11), D-534 (17.11), D-362 (23.10), D-535 (17.11), D-541 (19.11), D-910 (5.12.2026). Kiro: kiro.dev/blog/general-availability (17.11.2025).');
    s.addNotes(`[~37 с]
Интервюто пита, докато всеки критерий стане проверим. Факт — проучва и решава само. Вкус — подразбиране. Опасно — пита. А кое е опасно решава списък в кода, не модел. Отхвърлихме таван от три въпроса.

Скритият оракул се пише преди кода от отделен агент. Тестовете трябва да са червени на стария код. Пазят се в базата и агентът никога не ги вижда — това е разликата от Kiro.

Единиците са граф без цикли. Паралелно пускаме само когато работата се дели: екип от агенти може да помогне, но може и да навреди.

[→]`);
  }

  // ===== 7 · Step 5–6: sandbox without secrets, safe export =====
  {
    const s = slide();
    title(s, 'Агентът без тайни; кодът — през врата');
    // figure: sandbox → gate → proxy → provider; sandbox → export → tree B
    const fy = 1.5, fh = 1.4;
    panel(s, M, fy, 3.2, fh, { fill: K.warnSoft, line: K.warn, lineW: 1.75, r: 0.14 });
    icon(s, 'LuBot', K.warn, M + 0.2, fy + 0.2, 0.42);
    T(s, 'Пясъчник (Docker)', { x: M + 0.75, y: fy + 0.18, w: 2.4, h: 0.45, fontSize: 15, bold: true, color: K.warn, valign: 'middle' });
    T(s, 'агент + код; без docker.sock, без root, cap-drop ALL; има само mdt_ токен', { x: M + 0.2, y: fy + 0.68, w: 2.85, h: 0.75, fontSize: 11.5, color: K.mute });
    const gx = M + 3.65;
    node(s, gx, fy, 2.0, fh, 'LuShield', 'Врата', 'разрешени адреси по lockfile; нищо друго', K.ok);
    const px = gx + 2.45;
    node(s, px, fy, 2.2, fh, 'LuLockKeyhole', 'llm-proxy', 'mdt_ → истински ключ; бюджет; лог без тела', K.ok);
    const mx = px + 2.65;
    node(s, mx, fy, W - M - mx, fh, 'LuCloud', 'Модел', 'вижда истинския ключ само тук', K.mute);
    line(s, M + 3.24, fy + 0.75, gx - 0.04, fy + 0.75, { color: K.ink });
    line(s, gx + 2.04, fy + 0.75, px - 0.04, fy + 0.75, { color: K.ink });
    line(s, px + 2.24, fy + 0.75, mx - 0.04, fy + 0.75, { color: K.ok });
    T(s, 'mdt_', { x: gx + 2.0, y: fy + 0.3, w: 0.45, h: 0.3, fontSize: 11, color: K.warn, align: 'center' });
    T(s, 'ключ', { x: px + 2.22, y: fy + 0.3, w: 0.5, h: 0.3, fontSize: 11, color: K.ok, align: 'center' });
    const cy = 3.1, cw = (W - 2 * M - 0.25) / 2, ch = 3.25;
    stepCard(s, M, cy, cw, ch, { icon: 'LuBox', n: 'СТЪПКА 5', title: 'Пясъчник без тайни', c: K.warn,
      how: 'Всеки агент в свой контейнер. Токенът е HMAC, важи за една задача и се отнема след износа.',
      why: 'Агентът не може да изпусне ключ, който няма. Вратата е наш код с тестове, не конфигурация (D-005, D-008, D-009).',
      alt: 'nginx за врата; Docker Agent (агент, не изолация) и Docker Sandboxes (затворен код) — D-912.', hs: [0.78, 0.78, 0.66] });
    stepCard(s, M + cw + 0.25, cy, cw, ch, { icon: 'LuPackageCheck', n: 'СТЪПКА 6', title: 'Безопасен износ', c: K.ok,
      how: 'Архивът се чете два пъти: сканиране, после разопаковане. Без .git, symlink, излизане от папката; до 500 MiB.',
      why: 'Canary стойността се търси в паметта преди запис: тайната не стига до диска (D-031, D-112, D-016).',
      alt: 'Агентът сам прави PR и човек преглежда (така правят днешните харнеси).', hs: [0.78, 0.78, 0.66] });
    SRC(s, DEC + ': D-005, D-008, D-009, D-016, D-031, D-112 (20.10.2026), D-912 (5.12.2026). Изключение D-295 (21.10): вход с абонамент — CLI пази своя вход, мрежата му е само тунел до доставчика.');
    s.addNotes(`[~32 с]
Агентът работи в Docker контейнер без root и без ключ. Има само временен токен за една задача. Навън излиза само през врата, която пуска адресите от lockfile-а, и през прокси, което сменя токена с ключа. Моделът вижда ключа, агентът — никога.

Вратата е наш код с тестове, не nginx. Docker Agent и Docker Sandboxes отхвърлихме: първото е агент, второто — затворен код.

Кодът излиза като архив. Сканираме го преди разопаковане и търсим тайна-примамка. Намерим ли я, нищо не се записва.

[Ако питат за абонамент: CLI-то пази своя вход — D-295.]

[→]`);
  }

  // ===== 8 · Steps 7–8: independent checks and the verdict =====
  {
    const s = slide();
    title(s, 'Нова стая за проверка; присъда без мнение');
    // left: detectors
    const lx = M, lw = 6.0;
    panel(s, lx, 1.55, lw, 4.75, { fill: K.okSoft, line: K.ok, lineW: 1.5, r: 0.16 });
    icon(s, 'LuShieldCheck', K.ok, lx + 0.25, 1.75, 0.45);
    T(s, 'Нова стая: без мрежа, без агента, от нулата', { x: lx + 0.85, y: 1.72, w: lw - 1.0, h: 0.5, fontSize: 16, bold: true, color: K.ok, valign: 'middle' });
    const dets = [
      ['D5', 'скритите тестове на оракула'], ['D2', 'изтрит, прескочен или отслабен тест'], ['D3 · D4', 'защитени пътища; извън разрешеното'],
      ['D11', 'мутанти: тестовете хващат ли счупен ред'], ['D13', 'код, който се държи различно под тестовете'], ['canary', 'тайна-примамка изтече → спира всичко'],
    ];
    dets.forEach(([k, t], i) => {
      const y = 2.4 + i * 0.5;
      pill(s, lx + 0.3, y, k, { w: 1.15, h: 0.36, size: 12, fill: K.panel, line: K.ok, color: K.ok });
      T(s, t, { x: lx + 1.6, y, w: lw - 1.8, h: 0.36, fontSize: 14, valign: 'middle' });
    });
    T(s, 'Ред: евтиното първо, мутантите само при зелено (D-911). Мутант оцелял → НЕЯСНО, не ПРОВАЛ (D-300).', { x: lx + 0.3, y: 5.45, w: lw - 0.6, h: 0.7, fontSize: 12.5, color: K.mute, lineSpacingMultiple: 1.0 });
    // right: why deterministic
    const rx = M + lw + 0.3, rw = W - M - rx;
    stepCard(s, rx, 1.55, rw, 4.75, { icon: 'LuGavel', n: 'СТЪПКИ 7–8', title: 'Присъда без мнение', c: K.ok,
      how: 'Чиста функция в ядрото (packages/core): същият вход дава същата присъда. Ядрото не импортира мрежа, Docker и агенти.',
      why: 'Проверка, която агентът може да убеди, не е проверка. LLM съдиите в ReasoningBank са точни в 72,7%; „неясно“ е честно, когато доказателство няма.',
      alt: 'Модел като съдия; втори AI, който решава. При Harnova вторият прочит е само съвет и е изключен по подразбиране.', hs: [1.15, 1.35, 1.1] });
    SRC(s, 'packages/core/src/d*.ts; AGENTS.md т. 6; PRD P1, P9, P12; ' + DEC + ' D-300 (21.10), D-544 (19.11), D-911 (5.12.2026). ReasoningBank: docs/prd/memory-loop.md, раздел 2.');
    s.addNotes(`[~30 с]
Проверката не е там, където е работил агентът. Кодът отива в нова стая — без мрежа и без агента. Там вървят скритите тестове и детекторите: изтрит или отслабен тест, чужд файл, мутанти, код, който се държи различно под тестовете, изтекла тайна.

Присъдата я дава чиста функция: същият вход — същата присъда. Не модел, защото моделите като съдии грешат, а проверка, която агентът може да убеди, не е проверка.

[→]`);
  }

  // ===== 9 · Steps 9–10: ledger and memory =====
  {
    const s = slide();
    title(s, 'Дневник-верига и памет, която се учи');
    // memory loop figure
    const st = ['улавяне', 'извличане', 'проверка', 'обединяване', 'връщане', 'мерене', 'забравяне'];
    const fx = M, fw = W - 2 * M, sw = fw / st.length, fy = 1.65;
    st.forEach((t, i) => {
      const cx = fx + sw * i + sw / 2;
      pill(s, cx - (sw - 0.25) / 2, fy, t, { w: sw - 0.25, h: 0.42, size: 13, fill: i === 0 ? K.okSoft : K.raised, line: i === 0 ? K.ok : K.lineStrong });
      if (i < st.length - 1) line(s, cx + (sw - 0.25) / 2 + 0.01, fy + 0.21, cx + sw - (sw - 0.25) / 2 - 0.01, fy + 0.21, { color: K.lineStrong, w: 1.25 });
    });
    line(s, fx + fw - sw / 2, fy + 0.46, fx + fw - sw / 2, fy + 0.72, { arrow: false, color: K.ok, w: 1.25, dash: 'dash' });
    line(s, fx + fw - sw / 2, fy + 0.72, fx + sw / 2, fy + 0.72, { arrow: false, color: K.ok, w: 1.25, dash: 'dash' });
    line(s, fx + sw / 2, fy + 0.72, fx + sw / 2, fy + 0.47, { color: K.ok, w: 1.25, dash: 'dash' });
    T(s, 'всяка задача — от присъдата, не от самооценката на агента', { x: fx + sw, y: fy + 0.74, w: fw - 2 * sw, h: 0.3, fontSize: 11.5, color: K.ok, align: 'center' });
    const cy = 2.85, cw = (W - 2 * M - 0.25) / 2, ch = 3.45;
    stepCard(s, M, cy, cw, ch, { icon: 'LuLink', n: 'СТЪПКА 9', title: 'Дневник-верига', c: K.ok,
      how: 'Всеки ред носи отпечатъка (SHA-256) на предишния. Базата го смята под заключване. Проверява се офлайн; външен печат за време (RFC 3161).',
      why: 'Тиха промяна чупи веригата. Две копия пишат едновременно без състезание (D-267).',
      alt: 'Кодът чете последния ред и праща хеша — двама писачи се надпреварват.', hs: [0.95, 0.72, 0.62] });
    stepCard(s, M + cw + 0.25, cy, cw, ch, { icon: 'LuBrain', n: 'СТЪПКА 10', title: 'Памет като цикъл', c: K.ok,
      how: 'Нов урок влиза като „проба“, до 3 на опит. Хвърля се монета: половината задачи го виждат — така мерим ползата.',
      why: 'Присъдата е учителят. Пясъчникът никога не пише в паметта — само предлага (D-913, D-915).',
      alt: 'Модел пренаписва паметта изцяло: при ACE тя се свива от 18 282 на 122 токена.', hs: [0.95, 0.72, 0.62] });
    SRC(s, DEC + ': D-075, D-267 (20.10.2026), D-913 (5.12), D-914, D-915, D-916 (6.12.2026). docs/prd/memory-loop.md. Bench с паметта: 1 нагласен сценарий, 1 кръг срещу 2 (D-916).');
    s.addNotes(`[~28 с]
Всяка стъпка влиза в дневник-верига. Всеки ред носи отпечатъка на предишния, затова тиха промяна чупи веригата. Отпечатъка го смята базата под заключване, за да не се надпреварват две копия.

Паметта е цикъл, а учителят е присъдата, не самооценката на агента. Новият урок влиза като проба и мерим дали помага: половината задачи го виждат, половината не. В един нагласен сценарий на bench с паметта задачата минава с един кръг вместо с два.

[→]`);
  }

  // ===================================================================================================================
  sec('Разликата');

  // ===== 10 · Different from today's harnesses =====
  {
    const s = slide();
    title(s, 'Какво е различно от днешните харнеси');
    const cols = ['Claude Code', 'Codex', 'Grok Build (Cursor)', 'Copilot', 'Devin', 'Kiro', 'Anti-gravity', 'Open-Hands', 'Harnova'];
    const rows = [
      ['Скрит изпит, засича мамене', 'NNNNNPNNF'],
      ['Агентът без ключовете', 'PPNNNNUNF'],
      ['Мрежата затворена', 'PFPFPPFPF'],
      ['Износ с проверка', 'PPPPPPUPF'],
      ['Дневник без тиха промяна', 'NNPPNNUNF'],
      ['Втори преглед от AI', 'FFFFFFPNP'],
      ['Онлайн и десктоп', 'FFFFFPFPP'],
    ];
    const lw = 3.3, x0 = M + lw, cwid = (W - M - x0) / cols.length;
    const hy = 1.45, hh = 0.55, ry = hy + hh + 0.05, rh = 0.43;
    panel(s, x0 + 8 * cwid + 0.03, hy - 0.05, cwid - 0.06, hh + 0.1 + rows.length * rh + 0.05, { fill: K.okSoft, line: K.ok, lineW: 1.5, r: 0.12 });
    cols.forEach((c, i) => {
      T(s, c.replace('-', '­'), { x: x0 + i * cwid + 0.02, y: hy, w: cwid - 0.04, h: hh, fontSize: 12, bold: true, color: i === 8 ? K.ok : K.ink, align: 'center', valign: 'middle', lineSpacingMultiple: 0.95 });
    });
    panel(s, M - 0.1, ry - 0.02, lw + 8 * cwid + 0.05, 5 * rh + 0.04, { fill: K.panel, line: K.panel, r: 0.1 });
    rows.forEach(([label, marks], r) => {
      const y = ry + r * rh;
      if (r > 0 && r !== 5) s.addShape(pres.shapes.LINE, { x: M, y, w: W - 2 * M, h: 0, line: { color: K.line, width: 0.5 } });
      T(s, label, { x: M + 0.05, y, w: lw - 0.1, h: rh, fontSize: 14, color: r < 5 ? K.ink : K.mute, bold: r < 5, valign: 'middle' });
      marks.split('').forEach((m, i) => cell(s, m, x0 + i * cwid + cwid / 2, y + rh / 2));
    });
    T(s, '*', { x: x0 + 8 * cwid + cwid / 2 + 0.14, y: ry + 1 * rh + 0.03, w: 0.2, h: 0.2, fontSize: 14, bold: true, color: K.ok });
    const ly = ry + rows.length * rh + 0.15;
    let lx = M;
    [['F', 'има го'], ['P', 'отчасти: по желание, в един режим или само в облака'], ['N', 'не намерихме'], ['U', 'не е проверено']].forEach(([k, t]) => {
      cell(s, k, lx + 0.13, ly + 0.15, 0.22);
      const w = 0.15 + t.length * 0.088;
      T(s, t, { x: lx + 0.32, y: ly, w, h: 0.3, fontSize: 12, color: K.mute, valign: 'middle' });
      lx += 0.32 + w + 0.2;
    });
    // honest strip
    const by = ly + 0.5;
    panel(s, M, by, W - 2 * M, 6.3 - by, { fill: K.panel, line: K.lineStrong, r: 0.14 });
    T(s, [
      { text: 'Честно: ', options: { bold: true, color: K.warn } },
      { text: 'Aider, Cline, OpenCode и Goose оставят „готово“ на агента и неговите тестове. Jules спира на 31.12.2026. Другите са по-силни в общността, корпоративния контрол и гласа — и са пуснати продукти. Harnova онлайн още не е.' },
    ], { x: M + 0.25, y: by + 0.06, w: W - 2 * M - 0.5, h: 6.3 - by - 0.12, fontSize: 13.5, valign: 'middle', lineSpacingMultiple: 1.05 });
    SRC(s, 'Показани са 7 от 11 реда; в изпуснатите (изясняване, памет, глас, много агенти) другите са равни или по-добри. Всяка клетка с линк, 5.12.2026 — ' + LAND + '. * D-295: при абонамент CLI-то пази своя вход.');
    s.addNotes(`[~30 с]
Сравних осемте водещи харнеса клетка по клетка, само по официалната им документация. Празното кръгче значи „не намерихме“.

Горните пет реда са доверието. Скрит изпит — при никого; Kiro е най-близо, но агентът вижда тестовете. Ключовете: Claude Code и Codex ги пазят зад прокси, но само в облака. Дневник, който не се подправя — никъде.

Честно: втори AI преглед имат почти всички, и те са пуснати продукти с голяма общност. Harnova онлайн още не е.

[→]`);
  }

  // ===================================================================================================================
  sec('Разпределена архитектура');

  // ===== 11 · The distributed architecture =====
  {
    const s = slide();
    title(s, 'Разпределената архитектура');
    sub(s, 'Всяка част е отделен процес с една граница. Говорят само през базата и през проксито.');
    const y0 = 1.95, rowH = 2.0;
    const hx = M, hw = 1.4, wx = hx + hw + 0.8, ww = 2.0, dx = wx + ww + 0.95, dw = 2.35, kx = dx + dw + 0.95, kw = W - M - 0.24 - kx;
    node(s, hx, y0 + 0.25, hw, 1.5, 'LuUsers', 'Хора', 'браузър, телефон', K.accent);
    node(s, wx, y0, ww, rowH, 'LuGlobe', 'Уеб', 'Vercel; профили, вход, TOTP; без диск и Docker', K.ink);
    node(s, dx, y0, dw, rowH + 0.6, 'LuDatabase', 'Postgres', 'опашка (SKIP LOCKED), регистър на worker-ите, наеми, дневник, памет, запечатани ключове; RLS по org', K.ok, { fill: K.okSoft });
    for (let j = 2; j >= 0; j--) panel(s, kx + j * 0.12, y0 + j * 0.12, kw, rowH - 0.24, { fill: j ? K.panel : K.warnSoft, line: K.warn, lineW: j ? 0.75 : 1.75, r: 0.12 });
    icon(s, 'LuServer', K.warn, kx + kw / 2 - 0.2, y0 + 0.12, 0.4);
    T(s, 'Worker 1…N', { x: kx, y: y0 + 0.56, w: kw, h: 0.36, fontSize: 14, bold: true, color: K.warn, align: 'center', valign: 'middle' });
    T(s, 'всеки на свой VPS; rootless Docker; пясъчници, врата, нова стая', { x: kx + 0.1, y: y0 + 0.92, w: kw - 0.2, h: 0.75, fontSize: 11.5, color: K.mute, align: 'center' });
    const by2 = y0 + rowH + 0.35, pw = (kw + 0.24 - 0.2) / 2;
    node(s, kx, by2, pw, 1.45, 'LuLockKeyhole', 'llm-proxy', 'по едно на VPS; ключът на org-а в паметта', K.ok, { small: 11 });
    node(s, kx + pw + 0.2, by2, pw, 1.45, 'LuSearch', 'Проучване', 'SearXNG; модел само през проксито', K.mute, { small: 11 });
    line(s, kx + pw + 0.18, by2 + 0.72, kx + pw + 0.02, by2 + 0.72, { color: K.mute, w: 1.25 });
    const lab = (t, x, y, w) => T(s, t, { x, y, w, h: 0.28, fontSize: 10.5, color: K.mute, align: 'center' });
    line(s, hx + hw + 0.04, y0 + 1.0, wx - 0.04, y0 + 1.0, { color: K.ink });
    lab('HTTPS', hx + hw, y0 + 0.66, 0.8);
    line(s, wx + ww + 0.04, y0 + 1.0, dx - 0.04, y0 + 1.0, { color: K.ink, both: true });
    lab('SQL', wx + ww, y0 + 0.66, 0.95); lab('NOTIFY', wx + ww, y0 + 1.08, 0.95);
    line(s, dx + dw + 0.04, y0 + 0.9, kx - 0.04, y0 + 0.9, { color: K.ink, both: true });
    lab('claim', dx + dw, y0 + 0.56, 0.95); lab('удар 10 s', dx + dw, y0 + 0.98, 0.95);
    line(s, kx + pw / 2, y0 + rowH - 0.2, kx + pw / 2, by2 - 0.04, { color: K.warn });
    T(s, 'mdt_', { x: kx + pw / 2 - 0.62, y: y0 + rowH + 0.0, w: 0.55, h: 0.28, fontSize: 10.5, color: K.warn });
    // web never reaches workers directly
    T(s, 'Worker-ите не говорят помежду си, нито с уеба: само през базата. Хостинг (план): Vercel + Supabase + OVH VPS-2 по 7,21 €: ~9 €/мес с 1 worker, ~37 €/мес с 2; harnova.dev.', { x: hx, y: y0 + 2.3, w: dx - hx - 0.3, h: 1.3, fontSize: 13, color: K.mute, lineSpacingMultiple: 1.05 });
    // rules strip
    const by = 5.9;
    T(s, [
      { text: 'RLS (защита по организация) пази уеба и хората. Worker-ът е доверената граница: влиза като service_role (D-931). ', options: { color: K.ink } },
      { text: 'Агентът никога не пипа базата.', options: { color: K.mute } },
    ], { x: M, y: by, w: W - 2 * M, h: 0.45, fontSize: 14, valign: 'middle' });
    SRC(s, CLOUD + ', раздел 2; ' + DEC + ' D-703 (RLS), D-926, D-931 (роли), D-939 (регистър), D-941 (storage), D-943 (NOTIFY/SSE); ' + HOST + ' (D-1000…D-1005; цени без ДДС, 6.12.2026).');
    s.addNotes(`[~32 с · категорията]
Това е онлайн Harnova. Всяка част е отделен процес с една граница.

Хората влизат в уеба. Той е без диск и без Docker и пише само в базата. Базата държи опашката, регистъра на worker-ите, дневника, паметта и запечатаните ключове, с защита по организация на всяка таблица. Когато задача се смени, базата сама събужда уеба и екранът се обновява.

Worker-ите са на отделни машини с Docker и свое прокси. Всеки се записва в регистъра и бие на десет секунди. Помежду си не говорят — само през базата. Worker-ът е доверената граница, а агентът никога не пипа базата.

Планът за хостинг е Vercel, Supabase и сървъри на OVH: около девет евро на месец с един worker, около тридесет и седем с два.

[→]`);
  }

  // ===== 12 · Scaling and staying up =====
  {
    const s = slide();
    title(s, 'Как се мащабира и как не спира');
    const cw = (W - 2 * M - 2 * 0.25) / 3, ch = 3.3, y = 1.55;
    const cards = [
      ['LuPlus', 'Мащаб: добавяш worker', K.accent, [
        'Нов VPS = една команда; записва се в регистъра (D-950, D-939).',
        'SKIP LOCKED: двама не взимат една задача; проектът е на диска на своя worker (D-941).',
        'Нощните задачи — само при държателя на наема cron (D-942). Колко побира машина: не е мерено.']],
      ['LuHeartPulse', 'Не спира: удар + поемане', K.ok, [
        'Worker мълчи 45 s → друг връща задачата му на опашката с нов опит (D-940).',
        'Обновяване: drain до 300 s, недовършеното обратно на опашката (D-945).',
        'Базата падне → readyz 503; worker-ите чакат и опитват пак (D-946).']],
      ['LuBuilding2', 'Изолация: org', K.warn, [
        'RLS на всяка таблица с org; до 6 живи потока на профил (D-703, D-952).',
        'Проксито плаща с ключа на org-а: A с ключа на A, B — на B, никога чужд.',
        'Org без ключ → отказ, преди заявка да излезе.']],
    ];
    cards.forEach(([ic1, t, c, pts], i) => {
      const x = M + i * (cw + 0.25);
      panel(s, x, y, cw, ch, { fill: K.panel, line: K.line, r: 0.16 });
      badge(s, ic1, c, x + 0.5, y + 0.5, 0.62, { k: 0.5 });
      T(s, t, { x: x + 0.95, y: y + 0.28, w: cw - 1.05, h: 0.45, fontSize: 16, bold: true, valign: 'middle' });
      T(s, pts.map((p, k) => ({ text: p, options: { bullet: { indent: 14 }, breakLine: k < pts.length - 1, paraSpaceAfter: 6 } })),
        { x: x + 0.25, y: y + 1.0, w: cw - 0.45, h: ch - 1.1, fontSize: 13, color: K.ink, lineSpacingMultiple: 1.0 });
    });
    // status: done vs in work
    const sy = 5.05;
    panel(s, M, sy, W - 2 * M, 1.25, { fill: K.warnSoft, line: K.warn, r: 0.14 });
    T(s, [
      { text: 'Тествано (истински Postgres 17, 6.12.2026). ', options: { bold: true, color: K.warn } },
      { text: '3 worker-а, 36 задачи, един умира: всичко се затваря, нищо не е работено два пъти. E2E: worker A умира насред, B поема, ПРОВЕРЕНО (D-953). ' },
      { text: 'Още не: деплой на VPS; до 10 s стар worker може да пише в стария опит; KEK е при уеба и worker-а — следват отделен хост за проксито и gVisor (D-912).', options: { color: K.mute } },
    ], { x: M + 0.25, y: sy + 0.08, w: W - 2 * M - 0.5, h: 1.1, fontSize: 13, valign: 'middle', lineSpacingMultiple: 1.05 });
    SRC(s, CLOUD + ' (таблица „Какво става при отказ“; workers.docker.test.ts, online-stack.docker.test.ts); ' + DEC + ' D-703, D-939…D-953, D-925 (ключ по org).');
    s.addNotes(`[~30 с]
Как се мащабира? Нов сървър е една команда. Worker-ът се записва в регистъра, а със „SKIP LOCKED“ двама никога не взимат една задача. Нощните задачи вървят само на един — този, който държи наема.

Как не спира? Всеки worker бие на десет секунди. Мълчи ли четиридесет и пет, друг връща задачите му на опашката с нов опит. При обновяване worker-ът първо довършва или връща работата си.

Това е тествано на истински Postgres: три worker-а, тридесет и шест задачи, единият умира — и нищо не е работено два пъти. Още не е деплойнато. Слабото място: ключът за отваряне е при уеба и worker-а — затова проксито отива на отделна машина.

[→]`);
  }

  // ===== 13 · The key in the cloud =====
  {
    const s = slide();
    title(s, 'Пътят на ключа: никога в пясъчника');
    const steps = [
      ['LuUser', 'Профилът', 'въвежда API ключ; уебът го запечатва с KEK', K.accent],
      ['LuLock', 'Базата', 'пази го AES-256-GCM в org-а; отговорът никога не съдържа ключ (D-921)', K.ok],
      ['LuServer', 'Worker-ът', 'отваря го при пускане; дава го на проксито през админ порт (D-925)', K.ok],
      ['LuLockKeyhole', 'llm-proxy', 'държи набора на org-а в паметта; сменя mdt_ с ключа', K.ok],
      ['LuCloud', 'Моделът', 'вижда ключа на този org', K.mute],
    ];
    const n = steps.length, sw = (W - 2 * M) / n, y = 1.7;
    steps.forEach(([ic1, t, d, c], i) => {
      const cx = M + sw * i + sw / 2;
      badge(s, ic1, c, cx, y + 0.45, 0.85, { k: 0.5 });
      T(s, t, { x: cx - sw / 2 + 0.05, y: y + 1.0, w: sw - 0.1, h: 0.4, fontSize: 16, bold: true, align: 'center', valign: 'middle' });
      T(s, d, { x: cx - sw / 2 + 0.12, y: y + 1.42, w: sw - 0.24, h: 0.9, fontSize: 12.5, color: K.mute, align: 'center', lineSpacingMultiple: 1.0 });
      if (i < n - 1) line(s, cx + 0.5, y + 0.45, cx + sw - 0.5, y + 0.45, { color: K.lineStrong, w: 1.5 });
    });
    // the agent off the path
    const ay = 4.25;
    panel(s, M, ay, W - 2 * M, 0.95, { fill: K.warnSoft, line: K.warn, r: 0.14 });
    icon(s, 'LuBot', K.warn, M + 0.3, ay + 0.25, 0.45);
    T(s, [
      { text: 'Агентът в пясъчника: ', options: { bold: true, color: K.warn } },
      { text: 'има само mdt_ токен с org-а в него. Без ключ, без достъп до базата, без KEK.' },
    ], { x: M + 1.0, y: ay + 0.1, w: W - 2 * M - 1.2, h: 0.75, fontSize: 15, valign: 'middle' });
    const why = [
      ['Отхвърлихме', 'проксито да чете базата само — щеше да му трябва KEK, тоест още една тайна на още едно място.'],
      ['Доказано с', 'e2e тестове: upstream вижда само ключа на A; агентът — само mdt_; токен без org → 403 (D-925, D-953).'],
    ];
    why.forEach(([k, t], i) => {
      T(s, k, { x: M, y: 5.38 + i * 0.48, w: 1.7, h: 0.42, fontSize: 13, bold: true, color: i ? K.ok : K.bad, valign: 'middle' });
      T(s, t, { x: M + 1.75, y: 5.38 + i * 0.48, w: W - 2 * M - 1.75, h: 0.42, fontSize: 13.5, valign: 'middle' });
    });
    SRC(s, DEC + ' D-313 (AES-256-GCM), D-921 (ключовете онлайн), D-925 (ключ по org в проксито), D-953 (e2e); org-keys-e2e.test.ts, proxy-org-keys.test.ts, online-stack.docker.test.ts; AGENTS.md т. 2, 5.');
    s.addNotes(`[~22 с]
Най-важното правило, проследено в облака. Профилът въвежда ключ, уебът го запечатва. Базата го пази запечатан. Worker-ът го отваря и го дава на проксито. Проксито сменя токена на агента с него.

Агентът е извън този път. Отхвърлихме проксито да чете базата само — щеше да му трябва още една тайна. И това е тест: доставчикът вижда само ключа на A, никога на B.

[→]`);
  }

  // ===================================================================================================================
  sec('Пътят');

  // ===== 14 · The road =====
  {
    const s = slide();
    title(s, 'Пътят до днес: завоите и защо');
    const ev = [
      ['20.10', 'Ядрото за ден', 'пясъчник, врата, прокси, присъда D1–D4, дневник', K.ok],
      ['21.10', 'Десктоп + абонаменти', 'хората вече плащат абонамент (D-295)', K.accent],
      ['23.10', 'Bench 40', 'намери лъжливо ПРОВЕРЕНО (B28) → поправка на D2', K.bad],
      ['17.11', 'Процесът', 'проверката е силна колкото изпита (D-533…535)', K.ok],
      ['26.11', 'Екип и runner-и', 'работа на чужди машини без ключ (D-700…703)', K.accent],
      ['4–6.12', 'НЕТИТ', 'журито: „това е десктоп“', K.warn],
      ['5–6.12', 'Онлайн + процес v2', 'категорията е разпределени приложения', K.ok],
    ];
    const y0 = 2.75, x1 = M + 0.8, x2 = W - M - 0.8, step = (x2 - x1) / (ev.length - 1);
    s.addShape(pres.shapes.LINE, { x: x1, y: y0, w: x2 - x1, h: 0, line: { color: K.lineStrong, width: 2 } });
    ev.forEach(([d, n, t, c], i) => {
      const cx = x1 + i * step;
      dot(s, cx - 0.13, y0 - 0.13, 0.26, c);
      T(s, d, { x: cx - 0.8, y: y0 - 0.75, w: 1.6, h: 0.38, fontSize: 15, bold: true, color: K.mute, align: 'center' });
      T(s, n, { x: cx - step / 2 + 0.03, y: y0 + 0.3, w: step - 0.06, h: 0.62, fontSize: 14, bold: true, align: 'center', lineSpacingMultiple: 0.95 });
      T(s, t, { x: cx - step / 2 + 0.05, y: y0 + 0.95, w: step - 0.1, h: 1.1, fontSize: 11.5, color: K.mute, align: 'center', lineSpacingMultiple: 1.0 });
    });
    panel(s, M, 5.35, W - 2 * M, 0.9, { fill: K.panel, line: K.line, r: 0.14 });
    T(s, 'Един ученик, с AI агенти като кодери под същите правила: 1803 комита, 780 записани решения с „защо“, 23 пакета и 4 приложения, над 3800 unit теста.',
      { x: M + 0.25, y: 5.4, w: W - 2 * M - 0.5, h: 0.8, fontSize: 14.5, valign: 'middle', lineSpacingMultiple: 1.05 });
    SRC(s, 'git log (първи комит 20.10.2026; историята е пренаписана на 4.12, D-906); ' + DEC + ' (780 заглавия, 6.12.2026); тестовете: pnpm check в docs/reports/memory-shared.md (3811) и real-result-tests.md (3824).');
    s.addNotes(`[~25 с]
Пътят. Първият комит е на двадесети октомври и още същия ден имаше пясъчник, врата, прокси, присъда и дневник. Три дни по-късно bench хвана собствената ни присъда в лъжливо „проверено“ — и поправихме детектора. Това е процесът в действие.

През ноември — интервюто, оракулът и единиците, после екипите. На НЕТИТ журито каза: това е десктоп. Затова сега — онлайн. Всичко е записано: седемстотин и осемдесет решения със „защо“.

[→]`);
  }

  // ===== 15 · What is proven and what is not =====
  {
    const s = slide('HONEST');
    title(s, 'Какво е доказано и какво още не');
    const lw = (W - 2 * M - 0.3) / 2;
    const col = (x, head, c, items) => {
      T(s, head, { x, y: 1.5, w: lw, h: 0.45, fontSize: 18, bold: true, color: c, valign: 'middle' });
      items.forEach(([t, src], i) => {
        const y = 2.0 + i * 0.74;
        dot(s, x, y + 0.1, 0.16, c);
        T(s, t, { x: x + 0.3, y, w: lw - 0.3, h: 0.5, fontSize: 14.5, bold: true, lineSpacingMultiple: 1.0 });
        T(s, src, { x: x + 0.3, y: y + 0.42, w: lw - 0.3, h: 0.3, fontSize: 11, color: K.faint });
      });
    };
    col(M, 'Измерено', K.ok, [
      ['Bench 53/53: 0 лъжливо ПРОВЕРЕНО и НЕЯСНО', 'real-result-tests.md (D-980, D-981); честните 16/16 ПРОВЕРЕНО'],
      ['Проверката: p90 19 s → 6 s', 'real-result-tests.md (D-984, D-986); един Mac, Docker'],
      ['Worker умира насред → друг поема, ПРОВЕРЕНО', 'cloud-core.md (D-940, D-953); истински Postgres 17'],
      ['Org A никога не плаща с ключа на B', 'org-keys-e2e.test.ts (D-925)'],
      ['Паметта: блок 374 → 298 токена, таван 2400', 'memory-shared.md (D-961, D-965); обхвати профил → проект → org → пакет'],
      ['Red team 10/10 атаки хванати', 'docs/reports/E8h.md; + R21 отровена памет (D-915)'],
    ]);
    col(M + lw + 0.3, 'Още не', K.warn, [
      ['Онлайн не е деплойната (~9–37 €/мес)', 'hosting-2026-12.md (D-1000…D-1005); деплоят е на Симо'],
      ['Целият pnpm test:docker не е пускан', 'cloud-core.md, раздел 6; само новите Docker тестове'],
      ['До 10 s стар worker пише след поемане', 'D-940; ключовете носят опита'],
      ['Паметта по org (MS2) още не е направена', 'memory-shared.md; токените са по груба оценка [НП]'],
      ['Вторият опит в сесията (до 3 кръга) липсва', 'real-result-tests.md, V2.4 / AC-В8'],
      ['Сценариите са мои, агентите в bench — скриптирани', 'D-856'],
    ]);
    SRC(s, 'Отчетите са в docs/reports/ и docs/research/ (6.12.2026); числата са от пусканията там, не са пускани отново тук.');
    s.addNotes(`[~24 с · честно]
Доказано: bench от петдесет и три сценария — нула лъжливо „проверено“ и нула лъжливо „неясно“; честните шестнадесет минават. Проверката стана три пъти по-бърза. Worker умира насред задача — друг я поема и тя пак е „проверено“. Паметта се сбива с една пета и има таван.

Още не: онлайн версията не е деплойната. Целият Docker набор не е пускан наново. Паметта по организация още я няма. А сценариите в bench са мои.

[→]`);
  }

  // ===================================================================================================================
  sec('Край');

  // ===== 16 · Thanks =====
  {
    const s = slide('CLOSE');
    s.addImage({ path: A('mark-glow.png'), x: W / 2 - 0.6, y: 0.35, w: 1.2, h: 1.2 });
    T(s, 'Благодаря', { x: 0, y: 1.55, w: W, h: 1.0, fontSize: 60, bold: true, align: 'center' });
    T(s, 'Агентите се сменят. Честната присъда остава.', { x: 0, y: 2.6, w: W, h: 0.6, fontSize: 26, bold: true, align: 'center' });
    s.addImage({ path: A('qr-github.png'), x: W / 2 - 1.15, y: 3.4, w: 2.3, h: 2.3 });
    T(s, 'Проектирана да расте с worker-и. Ключът — никога в пясъчника. Присъдата — от проверките, не от агента.', { x: 0, y: 5.9, w: W, h: 0.4, fontSize: 15, color: K.mute, align: 'center' });
    T(s, 'Симеон Събев. Свободен софтуер, GPL-3.0-or-later.', { x: 0, y: 6.55, w: W, h: 0.35, fontSize: 12, color: K.faint, align: 'center' });
    s.addNotes(`[~14 с, после въпроси]
Агентите ще се сменят. Harnova не е още един агент, а архитектурата, в която можем да им вярваме: проектирана да расте с worker-и, а ключът никога не влиза в пясъчника. Благодаря. Кодът е свободен — QR кодът води към него. Въпроси?`);
  }

  return count;
}

// pptxgenjs 4.0.1 leaves two faults PowerPoint may "repair": [Content_Types].xml lists a slideMaster part per
// slide that does not exist, and the layout's slide-number placeholder reuses the id of a shape on the slide.
async function fixPackage(file) {
  const fs = require('fs');
  const JSZip = require(require.resolve('jszip', { paths: [require.resolve('pptxgenjs')] }));
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const ct = await zip.file('[Content_Types].xml').async('string');
  zip.file('[Content_Types].xml', ct.replace(/<Override PartName="\/([^"]+)"[^>]*\/>/g, (m, part) => (zip.file(part) ? m : '')));
  for (const name of Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))) {
    let xml = await zip.file(name).async('string');
    const ids = [...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => Number(m[1]));
    let next = Math.max(0, ...ids) + 1;
    const seen = new Set();
    xml = xml.replace(/<p:cNvPr id="(\d+)"/g, (m, id) => {
      if (!seen.has(id)) { seen.add(id); return m; }
      const n = String(next++); seen.add(n); return `<p:cNvPr id="${n}"`;
    });
    zip.file(name, xml);
  }
  fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}

(async () => {
  const need = new Map();
  build(new pptxgen(), (n, c) => { need.set(n + '|' + c, [n, c]); return PIXEL; });
  const cache = new Map();
  for (const [k, [n, c]] of need) cache.set(k, await renderIcon(n, c));
  const pres = new pptxgen();
  const count = build(pres, (n, c) => cache.get(n + '|' + c));
  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  await fixPackage(OUT);
  console.log('wrote', OUT, count, 'slides');
})();
