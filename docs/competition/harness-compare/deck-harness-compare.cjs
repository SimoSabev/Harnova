// Harnova сред харнесите — презентация, която сравнява Harnova с днешните харнеси за AI агенти, които пишат код
// (5.12.2026). Стилът и помощните функции са тези на deck-netit-v9.cjs (НЕТИТ 2026): тъмна тема, Helvetica Neue,
// една схема на слайд, малък надпис с източник на всеки факт, бележките под слайда са текстът на Симо (≈2,6 думи/s);
// [в квадратни скоби] са сценичните указания, не се четат. Фактите: docs/research/harness-landscape-2026-12.md.
// Ходът: проблемът → картата → таблицата → къде другите са по-силни → какво само Harnova → демо → архитектура →
// посока → благодаря; резервни: пазарът през 2026, как четем таблицата.
// Run: PPTX_SKILL=<pptx skill dir> NODE_PATH=<node_modules с pptxgenjs, react, react-dom, react-icons, sharp> \
//      node deck-harness-compare.cjs <out.pptx>      (NO_VIDEO=1 пропуска филма)
const pptxgen = require('pptxgenjs');
const fs = require('fs');
const path = require('path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const LU = require('react-icons/lu');
const sharp = require('sharp');
const { applyTheme } = require(process.env.PPTX_SKILL + '/scripts/apply_theme.js');

// Марката, фоновете и QR кодът са тези от НЕТИТ 2026 (не са в хранилището).
const ASSETS = process.env.ASSETS || '/Users/simo/Desktop/Harnova-материали/НЕТИТ-2026/източник/assets';
const A = (f) => path.join(ASSETS, f);
const FILM = process.env.FILM || '/Users/simo/Desktop/Harnova-материали/Harnova-film.mp4';
const OUT = process.argv[2] || 'Harnova-сравнение-харнеси.pptx';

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
const SOURCES = 'docs/research/harness-landscape-2026-12.md';

async function renderIcon(name, color) {
  const C = LU[name];
  if (!C) throw new Error('no icon ' + name);
  const svg = renderToStaticMarkup(React.createElement(C, { size: 256 })).replace(/currentColor/g, '#' + color);
  const buf = await sharp(Buffer.from(svg)).png().toBuffer();
  return 'image/png;base64,' + buf.toString('base64');
}

function build(pres, ic, dry) {
  pres.layout = 'LAYOUT_WIDE';
  pres.title = 'Harnova сред харнесите — кой проверява агента';
  pres.author = 'Симеон Събев';
  pres.theme = { headFontFace: FONT, bodyFontFace: FONT };

  const footer = () => [
    { image: { path: A('mark.png'), x: M, y: 6.95, w: 0.24, h: 0.24 } },
    { text: { text: 'Harnova', options: { x: M + 0.3, y: 6.95, w: 2, h: 0.24, fontFace: FONT, fontSize: 11, color: K.faint, margin: 0, valign: 'middle' } } },
  ];
  const num = () => ({ x: W - M - 0.6, y: 6.95, w: 0.6, h: 0.24, fontFace: FONT, fontSize: 11, color: K.faint, align: 'right', margin: 0 });
  pres.defineSlideMaster({ title: 'CONTENT', background: { color: K.canvas }, objects: footer(), slideNumber: num() });
  pres.defineSlideMaster({ title: 'STATEMENT', background: { path: A('bg-statement.png') }, objects: footer(), slideNumber: num() });
  pres.defineSlideMaster({ title: 'HONEST', background: { path: A('bg-honest.png') }, objects: footer(), slideNumber: num() });
  pres.defineSlideMaster({ title: 'COVER', background: { path: A('bg-cover.png') }, objects: [] });
  pres.defineSlideMaster({ title: 'CLOSE', background: { path: A('bg-close.png') }, objects: [] });

  // ---------- helpers (as in deck-netit-v9.cjs) ----------
  let count = 0;
  let section = '';
  const T = (s, text, o = {}) => s.addText(text, { fontFace: FONT, color: K.ink, margin: 0, isTextBox: true, valign: 'top', ...o });
  const panel = (s, x, y, w, h, o = {}) => s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: o.r || 0.14,
    fill: o.fill === 'none' ? { type: 'none' } : { color: o.fill || K.panel }, line: { color: o.line || K.line, width: o.lineW || 0.75, dashType: o.dash }, objectName: o.name });
  const dot = (s, x, y, d, color) => s.addShape(pres.shapes.OVAL, { x, y, w: d, h: d, fill: { color }, line: { color, width: 0 } });
  const line = (s, x1, y1, x2, y2, o = {}) => s.addShape(pres.shapes.LINE, {
    x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), flipH: x2 < x1, flipV: y2 < y1,
    line: { color: o.color || K.lineStrong, width: o.w || 2.5, dashType: o.dash, endArrowType: o.arrow === false ? undefined : 'triangle' } });
  const icon = (s, name, color, x, y, size) => s.addImage({ data: ic(name, color), x, y, w: size, h: size, altText: name.replace(/^Lu/, '') });
  const badge = (s, name, color, cx, cy, d, o = {}) => {
    s.addShape(pres.shapes.OVAL, { x: cx - d / 2, y: cy - d / 2, w: d, h: d, fill: { color: o.fill || K.panel }, line: { color: o.ring || color, width: o.ringW || 2 } });
    const k = d * (o.k || 0.5);
    icon(s, name, color, cx - k / 2, cy - k / 2, k);
  };
  const title = (s, t) => T(s, t, { x: M, y: 0.5, w: W - 2 * M, h: 0.95, fontSize: 40, bold: true, valign: 'middle' });
  const sec = (t) => { section = t; pres.addSection({ title: t }); };
  const slide = (master = 'CONTENT') => { count += 1; return pres.addSlide({ masterName: master, sectionTitle: section }); };
  const SRC = (s, text, y = 6.45) => T(s, text, { x: M, y, w: W - 2 * M, h: 0.3, fontSize: 11, color: K.faint });
  // a pill with a name
  const pill = (s, x, y, t, o = {}) => {
    const size = o.size || 14;
    const w = o.w || 0.4 + t.length * size * 0.0078;
    const h = o.h || 0.44;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: h / 2, fill: { color: o.fill || K.raised }, line: { color: o.line || K.lineStrong, width: o.lineW || 1 } });
    T(s, t, { x, y, w, h, fontSize: size, bold: o.bold !== false, color: o.color || K.ink, align: 'center', valign: 'middle', strike: o.strike ? 'sngStrike' : undefined });
    return w;
  };
  // a table mark: F = by default / fully, P = partly, N = not found, U = unverified
  const cell = (s, kind, cx, cy, d = 0.26) => {
    if (kind === 'F') s.addShape(pres.shapes.OVAL, { x: cx - d / 2, y: cy - d / 2, w: d, h: d, fill: { color: K.ok }, line: { color: K.ok, width: 1 } });
    else if (kind === 'P') {
      s.addShape(pres.shapes.OVAL, { x: cx - d / 2, y: cy - d / 2, w: d, h: d, fill: { color: K.warnSoft }, line: { color: K.warn, width: 1.5 } });
      dot(s, cx - d * 0.2, cy - d * 0.2, d * 0.4, K.warn);
    } else if (kind === 'N') s.addShape(pres.shapes.OVAL, { x: cx - d / 2, y: cy - d / 2, w: d, h: d, fill: { type: 'none' }, line: { color: K.lineStrong, width: 1.5 } });
    else T(s, '?', { x: cx - 0.2, y: cy - 0.2, w: 0.4, h: 0.4, fontSize: 16, bold: true, color: K.faint, align: 'center', valign: 'middle' });
  };

  // ===================================================================================================================
  sec('Проблемът');

  // ===== 1 · Cover =====
  {
    const s = slide('COVER');
    T(s, 'Harnova', { x: M, y: 1.7, w: 7.5, h: 1.2, fontSize: 80, bold: true });
    T(s, [{ text: 'Агентите пишат код.', options: { breakLine: true } }, { text: 'Кой ги проверява?', options: { color: K.accent } }],
      { x: M, y: 3.05, w: 7.8, h: 1.75, fontSize: 44, bold: true, lineSpacingMultiple: 1.05 });
    T(s, 'Harnova сред харнесите за AI агенти, декември 2026. Симеон Събев', { x: M, y: 6.6, w: 9, h: 0.35, fontSize: 15, color: K.faint });
    s.addImage({ path: A('mark-glow.png'), x: 8.45, y: 1.6, w: 4.1, h: 4.1 });
    s.addNotes(`[На екрана, докато залата се настани. Часовникът тръгва с първото изречение.]

Здравейте. Аз съм Симеон Събев. Днес няма да ви покажа още един агент, който пише код. Ще ви покажа къде стои Harnova сред всички тях — и какво липсва на всички тях.

[→]`);
  }

  // ===== 2 · The problem: the agent says "done" =====
  {
    const s = slide();
    title(s, 'Днес „готово“ казва самият агент');
    const nodes = [['LuCode', 'пише кода', 2.0, 2.55], ['LuFileCode', 'пише тестовете', 5.2, 2.55], ['LuPlay', 'пуска ги', 5.2, 4.75], ['LuMessageSquareText', 'казва „Готово“', 2.0, 4.75]];
    panel(s, M, 1.7, 6.0, 4.3, { fill: K.accentSoft, line: K.accent, lineW: 1.5, r: 0.2 });
    icon(s, 'LuBot', K.accent, M + 0.25, 1.85, 0.45);
    T(s, 'всичко прави един и същ агент', { x: M + 0.8, y: 1.85, w: 4.8, h: 0.45, fontSize: 15, color: K.accent, valign: 'middle' });
    nodes.forEach(([ic1, t, x, y]) => {
      badge(s, ic1, K.ink, x + 0.6, y + 0.35, 0.85, { ring: K.lineStrong, k: 0.5 });
      T(s, t, { x: x - 0.4, y: y + 0.82, w: 2.0, h: 0.38, fontSize: 16, bold: true, align: 'center' });
    });
    line(s, 3.15, 2.9, 5.6, 2.9, { color: K.accent });
    line(s, 5.8, 3.85, 5.8, 4.9, { color: K.accent });
    line(s, 5.25, 5.1, 3.15, 5.1, { color: K.accent });
    line(s, 2.6, 4.6, 2.6, 3.85, { color: K.accent });
    const rx = 7.35;
    T(s, [{ text: '57%', options: { color: K.bad, bold: true } }], { x: rx, y: 1.75, w: 2.6, h: 0.95, fontSize: 60, valign: 'middle' });
    T(s, 'от опитите на 7 водещи агента на 2026: пряк път вместо решение', { x: rx, y: 2.7, w: W - M - rx, h: 0.75, fontSize: 18, color: K.mute, lineSpacingMultiple: 1.05 });
    T(s, [{ text: '54%', options: { color: K.bad, bold: true } }], { x: rx, y: 3.65, w: 2.6, h: 0.95, fontSize: 60, valign: 'middle' });
    T(s, 'дори когато им кажат изрично „не мами“', { x: rx, y: 4.6, w: W - M - rx, h: 0.45, fontSize: 18, color: K.mute });
    T(s, 'Затова въпросът не е кой агент пише най-добре, а кой проверява.', { x: rx, y: 5.25, w: W - M - rx, h: 0.8, fontSize: 19, bold: true, lineSpacingMultiple: 1.05 });
    SRC(s, 'BAITBENCH, arXiv 2608.30724, 31.08.2026 — Claude Opus 4.6, Sonnet 4.6, GPT-5.4, Gemini 3.1 Pro, Gemini 3 Flash, DeepSeek V4 Pro, Kimi K2.5.', 6.45);
    s.addNotes(`[~30 с]
Днес почти във всеки харнес агентът пише кода, пише и тестовете, сам ги пуска и сам казва „готово“. Ученик, който сам си проверява контролното.

А когато има пряк път, моделите го хващат. В изследване от август седем от водещите агенти на тази година минават по пряк път в петдесет и седем процента от опитите. Дори когато им кажат изрично „не мами“ — пак в над половината.

Затова днес въпросът не е кой агент пише най-добре. Въпросът е кой проверява.

[→]`);
  }

  // ===================================================================================================================
  sec('Картата');

  // ===== 3 · The map of harnesses =====
  {
    const s = slide();
    title(s, 'Картата на харнесите');
    const lx = M, lw = 2.85, gx = 3.75, gw = W - M - gx;
    const colX = [gx, gx + 2.75, gx + 6.1, W - M - 0.1];
    ['на твоя компютър', 'и на компютъра, и в облака', 'в облака'].forEach((t, i) => {
      T(s, t, { x: colX[i], y: 1.5, w: colX[i + 1] - colX[i], h: 0.35, fontSize: 14, color: K.mute, align: 'center', valign: 'middle' });
    });
    const rows = [
      ['Независима присъда', 'скрит изпит, нова стая', K.ok, K.okSoft],
      ['Тестове преди кода', 'но агентът ги вижда', K.warn, K.panel],
      ['Ревю агент + CI', 'втори AI чете кода', K.mute, K.panel],
      ['Агентът сам', 'неговите тестове', K.faint, K.panel],
    ];
    const ry0 = 1.95, rh = 1.0, rg = 0.08;
    rows.forEach(([t, d, c, fill], i) => {
      const y = ry0 + i * (rh + rg);
      panel(s, lx, y, W - 2 * M, rh, { fill, line: i === 0 ? K.ok : K.line, lineW: i === 0 ? 1.5 : 0.75, r: 0.12 });
      T(s, t, { x: lx + 0.25, y: y + 0.17, w: lw, h: 0.38, fontSize: 17, bold: true, color: i === 0 ? K.ok : K.ink, valign: 'middle' });
      T(s, d, { x: lx + 0.25, y: y + 0.55, w: lw, h: 0.32, fontSize: 14, color: c === K.faint ? K.mute : c, valign: 'middle' });
    });
    // arrow up: who decides "done"
    line(s, gx - 0.12, ry0 + 4 * (rh + rg) - 0.15, gx - 0.12, ry0 + 0.15, { color: K.lineStrong, w: 1.5 });
    const rowY = (i) => ry0 + i * (rh + rg) + (rh - 0.44) / 2;
    const PH = 0.38, PG = 0.1;
    const place = (i, col, names, o = {}) => {
      // names in one cell, wrapped into lines that fit the cell, each line centred; the lines centred in the row
      const cx0 = colX[col], cwid = colX[col + 1] - colX[col];
      const ws = names.map((n) => 0.36 + n.length * 0.112);
      const lines = [[]];
      let used = 0;
      names.forEach((n, k) => {
        const need = (lines[lines.length - 1].length ? PG : 0) + ws[k];
        if (used + need > cwid - 0.1 && lines[lines.length - 1].length) { lines.push([]); used = 0; }
        used += (lines[lines.length - 1].length ? PG : 0) + ws[k];
        lines[lines.length - 1].push(k);
      });
      const top = ry0 + i * (rh + rg) + (rh - (lines.length * PH + (lines.length - 1) * 0.08)) / 2;
      lines.forEach((ks, li) => {
        const tw = ks.reduce((a, k) => a + ws[k], 0) + (ks.length - 1) * PG;
        let x = cx0 + (cwid - tw) / 2;
        ks.forEach((k) => { pill(s, x, top + li * (PH + 0.08), names[k], { w: ws[k], h: PH, ...(o.style ? o.style(names[k]) : {}) }); x += ws[k] + PG; });
      });
    };
    // row 0 — Harnova
    pill(s, gx + 0.25, rowY(0), 'Harnova', { w: 1.5, fill: K.okSoft, line: K.ok, lineW: 1.75, color: K.ok });
    T(s, 'десктоп + онлайн (онлайн е в кода). Вътре пуска Claude Code, Codex, Copilot, Cursor, Gemini, Kimi, MiniMax',
      { x: gx + 2.0, y: rowY(0) - 0.08, w: gw - 2.15, h: 0.6, fontSize: 14, color: K.ink, valign: 'middle', lineSpacingMultiple: 1.0 });
    // row 1 — Kiro
    place(1, 1, ['Kiro']);
    // row 2 — review agent + CI
    place(2, 1, ['Claude Code', 'Codex', 'Grok Build', 'Antigravity']);
    place(2, 2, ['Copilot', 'Devin', 'Jules'], { style: (n) => (n === 'Jules' ? { strike: true, color: K.faint, fill: K.panel, line: K.line } : {}) });
    // row 3 — the agent alone
    place(3, 0, ['Aider', 'Cline', 'OpenCode', 'Goose']);
    place(3, 1, ['OpenHands']);
    SRC(s, 'Позициите са наша преценка по публичната документация, 5.12.2026. Grok Build = бившият Cursor; Jules спира на 31.12.2026. Източници: ' + SOURCES + '.', 6.45);
    s.addNotes(`[~45 с]
Ето картата. Хоризонтално — къде работи агентът: на твоя компютър, в облака или и на двете. Вертикално — кой казва „готово“.

Най-долу са тези, при които „готово“ казва агентът с неговите тестове, а ти гледаш отстрани: Aider, Cline, OpenCode, Goose, OpenHands. Над тях — големите: Claude Code, Codex, Grok Build, което допреди август беше Cursor, Copilot, Devin. Те добавят втори AI, който чете кода, и пускат CI. Kiro отива една стъпка по-нагоре: пише тестове от изискванията преди кода — но агентът ги вижда.

Най-горе — независима присъда: изпит, който агентът не вижда, и проверка в нова стая. Сред продуктите там намерихме само Harnova. И Harnova не им е конкурент — пуска седем агента вътре в себе си, четири от тях са на тази карта, и проверява кода им.

[→]`);
  }

  // ===================================================================================================================
  sec('Сравнението');

  // ===== 4 · The comparison table =====
  {
    const s = slide();
    title(s, 'Сравнение по това, което има значение');
    const cols = ['Claude Code', 'Codex', 'Grok Build (Cursor)', 'Copilot', 'Devin', 'Kiro', 'Anti-gravity', 'Open-Hands', 'Harnova'];
    const rows = [
      ['Втори преглед от AI', 'FFFFFFPNP'],
      ['Скрит изпит, засича мамене', 'NNNNNPNNF'],
      ['Мрежата затворена', 'PFPFPPFPF'],
      ['Агентът без ключовете', 'PPNNNNUNF'],
      ['Износ с проверка', 'PPPPPPUPF'],
      ['Дневник без тиха промяна', 'NNPPNNUNF'],
      ['Изясняване преди задачата', 'FFFFUFFUF'],
      ['Много агенти и модели', 'PFFFFFPFF'],
      ['Памет', 'FFPFFFUNF'],
      ['Глас', 'PFFPFNFNF'],
      ['Онлайн и десктоп', 'FFFFFPFPP'],
    ];
    const lw = 3.2, x0 = M + lw, cwid = (W - M - x0) / cols.length;
    const hy = 1.5, hh = 0.55, ry = hy + hh + 0.05, rh = 0.4;
    // Harnova column
    panel(s, x0 + 8 * cwid + 0.03, hy - 0.05, cwid - 0.06, hh + 0.1 + rows.length * rh + 0.05, { fill: K.okSoft, line: K.ok, lineW: 1.5, r: 0.12 });
    cols.forEach((c, i) => {
      T(s, c.replace('-', '­'), { x: x0 + i * cwid + 0.02, y: hy, w: cwid - 0.04, h: hh, fontSize: 12, bold: true, color: i === 8 ? K.ok : K.ink, align: 'center', valign: 'middle', lineSpacingMultiple: 0.95 });
    });
    // band for the rows where the harnesses differ
    panel(s, M - 0.1, ry - 0.02, lw + 8 * cwid + 0.05, 6 * rh + 0.04, { fill: K.panel, line: K.panel, r: 0.1 });
    rows.forEach(([label, marks], r) => {
      const y = ry + r * rh;
      if (r > 0 && r !== 6) s.addShape(pres.shapes.LINE, { x: M, y, w: W - 2 * M, h: 0, line: { color: K.line, width: 0.5 } });
      T(s, label, { x: M + 0.05, y, w: lw - 0.1, h: rh, fontSize: 14, color: r < 6 ? K.ink : K.mute, bold: r < 6, valign: 'middle' });
      marks.split('').forEach((m, i) => cell(s, m, x0 + i * cwid + cwid / 2, y + rh / 2));
    });
    // the asterisk on Harnova's key
    T(s, '*', { x: x0 + 8 * cwid + cwid / 2 + 0.14, y: ry + 3 * rh + 0.02, w: 0.2, h: 0.2, fontSize: 14, bold: true, color: K.ok });
    // legend
    const ly = 6.58;
    let lx = M;
    [['F', 'има го'], ['P', 'отчасти: по желание, в един режим или само в облака'], ['N', 'не намерихме'], ['U', 'не е проверено']].forEach(([k, t]) => {
      cell(s, k, lx + 0.13, ly + 0.15, 0.22);
      const w = 0.15 + t.length * 0.088;
      T(s, t, { x: lx + 0.32, y: ly, w, h: 0.3, fontSize: 12, color: K.mute, valign: 'middle' });
      lx += 0.32 + w + 0.2;
    });
    T(s, '* при абонамент CLI-то пази своя вход (D-295) · източници: ' + SOURCES, { x: M + 1.8, y: 6.95, w: W - 2 * M - 2.6, h: 0.24, fontSize: 11, color: K.faint, valign: 'middle' });
    s.addNotes(`[~60 с · това е сърцето на презентацията]
Сравних осемте най-важни харнеса по единадесет неща. Всяко „има“ и „отчасти“ е от официалната им документация, прочетена днес, с линк; празното значи „не го намерихме“.

Горните шест реда са проверката и сигурността. Втори AI, който чете кода, вече имат почти всички — при Harnova той е само съветник и е изключен по подразбиране, защото присъдата идва от проверките. Но изпит, написан преди кода и скрит от агента, и засичане на мамене — не намерихме при никого. Kiro е най-близо, с тестове от изискванията, но агентът ги вижда.

Мрежата: при половината е отворена, освен ако не я затвориш. Ключовете: при повечето тайните стоят в средата на агента — той може да ги прочете. Claude Code и Codex ги пазят зад прокси, но само в облака. Дневник, който не може да се промени тихо — никъде; най-близо са подписаните комити на Copilot и Grok Build.

Долните пет реда са удобството — и тук другите са поне толкова добри. Почти всички изясняват задачата преди работа, повечето имат памет и глас. А онлайн — те са пуснати продукти, Harnova още не е.

[→]`);
  }

  // ===== 5 · Where the others are stronger =====
  {
    const s = slide('HONEST');
    title(s, 'Къде другите са по-силни');
    const cards = [
      ['LuUsers', 'Общност', 'OpenCode ≈ 231 хил. звезди в GitHub, OpenHands 94,9 хил. Harnova прави един ученик.'],
      ['LuGitPullRequest', 'Мястото на кода', 'Copilot живее в GitHub: от задачата до сливането, с проверка за уязвимости.'],
      ['LuCloud', 'Паралелност', 'Devin и Grok Build пускат много агенти в облака и връщат видео като доказателство.'],
      ['LuBuilding2', 'Големи фирми', 'Вход през фирмата, SOC 2, одитни API-та, работа в собствената мрежа на фирмата.'],
      ['LuKeyRound', 'Тайните в облака', 'Claude Code и Codex пазят тайните зад прокси — като Harnova, но само в облака.'],
      ['LuSmartphone', 'Глас и телефон', 'Двупосочен глас: Codex, Grok Build, Devin, Antigravity. Мобилни приложения — половината.'],
    ];
    const cols = 3, gap = 0.3, cw = (W - 2 * M - (cols - 1) * gap) / cols, ch = 2.0;
    cards.forEach(([ic1, t, d], i) => {
      const x = M + (i % cols) * (cw + gap), y = 1.6 + Math.floor(i / cols) * (ch + 0.2);
      panel(s, x, y, cw, ch, { fill: K.panel, line: K.line, r: 0.16 });
      badge(s, ic1, K.warn, x + 0.55, y + 0.55, 0.7, { k: 0.5 });
      T(s, t, { x: x + 1.05, y: y + 0.3, w: cw - 1.2, h: 0.5, fontSize: 19, bold: true, valign: 'middle' });
      T(s, d, { x: x + 0.3, y: y + 0.98, w: cw - 0.55, h: 0.9, fontSize: 15, color: K.mute, lineSpacingMultiple: 1.05 });
    });
    T(s, 'И всички те са пуснати продукти. Онлайн версията на Harnova е в кода, но още не е пусната.',
      { x: M, y: 5.95, w: W - 2 * M, h: 0.4, fontSize: 17, bold: true, color: K.warn, valign: 'middle' });
    SRC(s, 'Звездите: GitHub, 5.12.2026. Останалото: документацията на продуктите, 5.12.2026 — ' + SOURCES + '.', 6.45);
    s.addNotes(`[~40 с · честно]
Нека бъда честен къде другите са по-силни.

Общността: OpenCode има около двеста и трийсет хиляди звезди в GitHub. Harnova я прави един ученик. Copilot живее там, където вече е кодът — в GitHub. Devin и Grok Build пускат много агенти в облака и връщат видео. Големите фирми имат вход през фирмата, одит и собствени мрежи.

Claude Code и Codex вече пазят тайните зад прокси — същата идея като Harnova, но само в облака. Двупосочен глас имат четири от тях.

И най-важното: те са пуснати продукти. Онлайн версията на Harnova е написана, но още не е пусната.

[→]`);
  }

  // ===== 6 · What only Harnova does (together) =====
  {
    const s = slide();
    title(s, 'Това заедно не намерихме другаде');
    const items = [
      ['LuMail', 'Скрит изпит, написан преди кода', 'агентът не го вижда; тестовете са червени на стария код'],
      ['LuShieldCheck', 'Проверка в нова стая', 'без мрежа и без агента, от нулата'],
      ['LuVenetianMask', 'Засича мамене', 'изтрити или отслабени тестове, код само за тестовете, нарочно счупени редове'],
      ['LuCircleHelp', 'Честно „неясно“', 'три присъди: проверено, провал, неясно — не само зелено и червено'],
      ['LuKeyRound', 'Ключът никога не влиза', 'агентът има само временен пропуск; ключът е в проксито (вход с абонамент: D-295)'],
      ['LuLink', 'Дневник-верига', 'всяка стъпка с отпечатък; външен печат за време'],
    ];
    const gap = 0.35, cw = (W - 2 * M - gap) / 2, rh = 1.05;
    items.forEach(([ic1, t, d], i) => {
      const x = M + (i % 2) * (cw + gap), y = 1.65 + Math.floor(i / 2) * (rh + 0.12);
      badge(s, ic1, K.ok, x + 0.45, y + 0.48, 0.8, { k: 0.5 });
      T(s, t, { x: x + 1.05, y: y + 0.05, w: cw - 1.1, h: 0.45, fontSize: 20, bold: true, valign: 'middle' });
      T(s, d, { x: x + 1.05, y: y + 0.5, w: cw - 1.1, h: 0.5, fontSize: 15, color: K.mute, lineSpacingMultiple: 1.0 });
    });
    const by = 5.25;
    panel(s, M, by, W - 2 * M, 1.0, { fill: K.panel, line: K.lineStrong, r: 0.16 });
    icon(s, 'LuSearch', K.mute, M + 0.3, by + 0.3, 0.4);
    T(s, 'Най-близо: Kiro пише тестове от изискванията преди кода — но агентът ги вижда, и Kiro сам казва, че не са доказателство. Части от това имат и няколко малки проекта с отворен код (0–3 звезди).',
      { x: M + 0.95, y: by + 0.1, w: W - 2 * M - 1.2, h: 0.8, fontSize: 15, color: K.ink, valign: 'middle', lineSpacingMultiple: 1.05 });
    SRC(s, 'Kiro: kiro.dev/docs/specs/correctness (4.08.2026), kiro.dev/blog/general-availability (17.11.2025). Малките проекти: BlindCheck, rhdetect, Patchwork. Harnova: D2, D5, D11, D13, llm-proxy, ledger.', 6.45);
    s.addNotes(`[~45 с]
Какво тогава прави само Harnova? Поотделно някои части ги има и другаде. Заедно — не намерихме.

Изпитът се пише от целта преди кода, и агентът никога не го вижда. Проверката е в нова, празна стая — без мрежа и без агента. Harnova засича мамене: изтрит или отслабен тест, код, който се държи различно само под тестовете, а и нарочно чупи редове, за да види дали тестовете забелязват. Казва честно „неясно“, когато доказателството липсва. Ключът за AI никога не влиза при агента — при вход с абонамент CLI-то пази само своя вход. И всяка стъпка е във верига, която не може да се промени тихо.

Най-близо е Kiro — но агентът вижда тестовете, и Kiro сам казва, че не са доказателство.

[→]`);
  }

  // ===================================================================================================================
  sec('Демо');

  // ===== 7 · Demo =====
  {
    const s = slide();
    title(s, 'Демо: една задача докрай');
    const steps = [['LuMessageSquareText', 'задача'], ['LuMessagesSquare', 'интервю'], ['LuMail', 'скрит изпит'], ['LuBox', 'пясъчник'], ['LuGavel', 'присъда']];
    const sw = (W - 2 * M) / steps.length;
    steps.forEach(([ic1, t], i) => {
      const cx = M + sw * i + sw / 2;
      badge(s, ic1, i === 2 || i === 4 ? K.ok : K.accent, cx, 1.78, 0.52, { k: 0.5 });
      T(s, t, { x: cx - sw / 2, y: 2.08, w: sw, h: 0.32, fontSize: 15, bold: true, align: 'center', valign: 'middle' });
      if (i < steps.length - 1) line(s, cx + 0.42, 1.78, cx + sw - 0.42, 1.78, { color: K.lineStrong, w: 1.5 });
    });
    const vh = 3.75, vw = vh * 16 / 9, vx = (W - vw) / 2, vy = 2.55;
    const poster = 'data:image/png;base64,' + fs.readFileSync(A('film-poster.png')).toString('base64');
    s.addImage({ path: A('film-poster.png'), x: vx, y: vy, w: vw, h: vh, objectName: 'Harnova-film poster' });
    if (!process.env.NO_VIDEO && !dry) s.addMedia({ type: 'video', path: FILM, x: vx, y: vy, w: vw, h: vh, cover: poster, objectName: 'Harnova-film' });
    SRC(s, 'На живо с Nova, както на НЕТИТ (docs/demo/netit-2026-script.md). Ако приложението не тръгне — кликни върху филма (1:36).', 6.45);
    s.addNotes(`[Демото, ≈ 3 мин. Приложението е отпред на цял екран; редът е този от docs/demo/netit-2026-script.md.]
[Кажи само: „Нека Harnova сама се покаже.“ — после две пляскания или ⌥⌘N.]
[Задачата на глас: „Направи малък онлайн магазин: продукти, търсене и количка с обща сума.“ Ти натискаш само „Одобри и пусни“.]
[Ако приложението падне: ⌘Tab тук и кликни върху филма. Кажи: „Това е същото, на запис.“]

[След демото, ако има време, едно изречение:] Видяхте разликата от таблицата: агентът каза „готово“, а присъдата дойде от проверките.

[→]`);
  }

  // ===================================================================================================================
  sec('Архитектура');

  // ===== 8 · Architecture =====
  {
    const s = slide();
    title(s, 'Как е построена');
    const cy = 3.2;
    T(s, 'Ти', { x: M, y: 1.6, w: 1.8, h: 0.4, fontSize: 16, bold: true, color: K.mute });
    [['LuMonitor', 'десктоп'], ['LuGlobe', 'уеб'], ['LuSmartphone', 'телефон'], ['LuTerminal', 'CLI'], ['LuMic', 'Nova']].forEach(([ic1, t], i) => {
      const y = 2.05 + i * 0.5;
      icon(s, ic1, K.ink, M, y, 0.32);
      T(s, t, { x: M + 0.42, y: y - 0.02, w: 1.3, h: 0.36, fontSize: 14, valign: 'middle' });
    });
    line(s, 2.1, cy, 2.55, cy);
    panel(s, 2.65, 2.1, 2.2, 2.2, { fill: K.panel, line: K.lineStrong, lineW: 1.5, r: 0.16 });
    icon(s, 'LuServer', K.ink, 2.65 + 1.1 - 0.35, 2.25, 0.7);
    T(s, 'Сървър', { x: 2.65, y: 3.0, w: 2.2, h: 0.4, fontSize: 17, bold: true, align: 'center' });
    T(s, 'интервю, изпит, план, памет', { x: 2.75, y: 3.4, w: 2.0, h: 0.7, fontSize: 14, color: K.mute, align: 'center' });
    line(s, 4.95, cy, 5.4, cy);
    for (let j = 2; j >= 0; j--) panel(s, 5.5 + j * 0.14, 2.0 + j * 0.14, 2.1, 2.2, { fill: j ? K.panel : K.accentSoft, line: K.accent, lineW: j ? 0.75 : 2, r: 0.16 });
    icon(s, 'LuBox', K.accent, 5.5 + 1.05 - 0.35, 2.15, 0.7);
    T(s, 'Пясъчници', { x: 5.5, y: 2.9, w: 2.1, h: 0.4, fontSize: 17, bold: true, color: K.accent, align: 'center' });
    T(s, '7 агента, паралелно, без ключ', { x: 5.6, y: 3.3, w: 1.9, h: 0.7, fontSize: 14, color: K.mute, align: 'center' });
    line(s, 8.0, cy, 8.45, cy, { color: K.ink });
    T(s, 'кодът', { x: 7.75, y: cy + 0.08, w: 0.95, h: 0.3, fontSize: 12, color: K.mute, align: 'center' });
    panel(s, 8.55, 2.1, 2.2, 2.2, { fill: K.okSoft, line: K.ok, lineW: 2, r: 0.16 });
    icon(s, 'LuShieldCheck', K.ok, 8.55 + 1.1 - 0.35, 2.25, 0.7);
    T(s, 'Нова стая', { x: 8.55, y: 3.0, w: 2.2, h: 0.4, fontSize: 17, bold: true, color: K.ok, align: 'center' });
    T(s, 'скритият изпит + 12 проверки', { x: 8.65, y: 3.4, w: 2.0, h: 0.7, fontSize: 14, color: K.mute, align: 'center' });
    line(s, 10.85, cy, 11.3, cy);
    badge(s, 'LuGavel', K.ink, 11.95, cy - 0.55, 0.75, { ring: K.lineStrong, k: 0.5 });
    T(s, 'присъда', { x: 11.35, y: cy - 0.15, w: 1.2, h: 0.3, fontSize: 13, color: K.mute, align: 'center' });
    badge(s, 'LuLink', K.ink, 11.95, cy + 0.6, 0.75, { ring: K.lineStrong, k: 0.5 });
    T(s, 'дневник', { x: 11.35, y: cy + 1.0, w: 1.2, h: 0.3, fontSize: 13, color: K.mute, align: 'center' });
    const by = 5.25;
    line(s, 3.75, 4.35, 3.75, by - 0.38, { arrow: false, color: K.lineStrong, w: 1.5 });
    badge(s, 'LuDatabase', K.ink, 3.75, by, 0.7, { ring: K.lineStrong, k: 0.52 });
    T(s, 'Postgres: опашка', { x: 4.2, y: by - 0.2, w: 2.2, h: 0.4, fontSize: 14, color: K.mute, valign: 'middle' });
    line(s, 6.7, 4.5, 6.7, by - 0.33, { color: K.ok, w: 1.5 });
    badge(s, 'LuShield', K.ok, 6.7, by + 0.02, 0.62, { k: 0.52 });
    T(s, 'врата + прокси → моделите', { x: 7.1, y: by - 0.2, w: 2.9, h: 0.4, fontSize: 14, color: K.mute, valign: 'middle' });
    badge(s, 'LuCpu', K.ok, 10.35, by, 0.62, { k: 0.52 });
    T(s, 'ядро на присъдата: чисти функции', { x: 10.75, y: by - 0.3, w: 1.9, h: 0.6, fontSize: 13, color: K.mute, valign: 'middle', lineSpacingMultiple: 1.0 });
    SRC(s, 'TypeScript монорепо: 4 приложения и 23 пакета; zod на всяка граница; всеки пясъчник е отделен Docker контейнер. Агентите: Claude Code, Codex, Copilot, Cursor, Gemini, Kimi, MiniMax.', 6.45);
    s.addNotes(`[~35 с]
Как е построена. Работиш от десктопа, от уеб, от телефона, от командния ред — или с глас, през Nova.

Сървърът прави интервюто, изпита и плана. Агентите — седем различни, от Claude Code до Gemini — работят паралелно, всеки в свой контейнер, без ключ. Единственият им изход е през вратата и проксито към модела. Кодът отива в нова стая: скритият изпит и дванадесет проверки. Присъдата отива в дневника. Задачите стоят в опашка в Postgres, така че срив не губи нищо. А ядрото, което дава присъдата, е от чисти функции — без мрежа и без файлове.

[→]`);
  }

  // ===================================================================================================================
  sec('Посока');

  // ===== 9 · Direction =====
  {
    const s = slide('STATEMENT');
    title(s, 'Посоката: проверката за всеки агент');
    T(s, 'Агентите се сменят: купуват ги, спират ги, преименуват ги. Проверката остава.',
      { x: M, y: 1.45, w: W - 2 * M, h: 0.45, fontSize: 19, color: K.mute, valign: 'middle' });
    // agents → Harnova → verdict
    const ay = 2.25;
    ['Claude Code', 'Codex', 'Copilot', 'Grok Build', 'Devin', 'твоят агент'].forEach((n, i) => {
      pill(s, M, ay + i * 0.5, n, { w: 2.0, h: 0.4, size: 14, fill: n === 'твоят агент' ? K.panel : K.raised, line: n === 'твоят агент' ? K.mute : K.lineStrong, color: n === 'твоят агент' ? K.mute : K.ink });
    });
    line(s, M + 2.15, ay + 1.45, 3.75, ay + 1.45, { color: K.ink });
    panel(s, 3.85, ay + 0.35, 3.0, 2.2, { fill: K.okSoft, line: K.ok, lineW: 2, r: 0.18 });
    s.addImage({ path: A('mark.png'), x: 3.85 + 1.5 - 0.35, y: ay + 0.55, w: 0.7, h: 0.7 });
    T(s, 'Harnova', { x: 3.85, y: ay + 1.3, w: 3.0, h: 0.4, fontSize: 19, bold: true, color: K.ok, align: 'center' });
    T(s, 'изпит + нова стая', { x: 3.85, y: ay + 1.7, w: 3.0, h: 0.4, fontSize: 15, color: K.ink, align: 'center' });
    line(s, 6.95, ay + 1.45, 7.6, ay + 1.45);
    [['ПРОВЕРЕНО', K.ok], ['ПРОВАЛ', K.bad], ['НЕЯСНО', K.warn]].forEach(([t, c], i) => {
      const y = ay + 0.85 + i * 0.45;
      dot(s, 7.7, y + 0.07, 0.26, c);
      T(s, t, { x: 8.05, y, w: 1.6, h: 0.4, fontSize: 15, bold: true, color: c, valign: 'middle' });
    });
    // next steps
    const nx = 9.9, nw = W - M - nx;
    T(s, 'Следващи стъпки', { x: nx, y: ay - 0.05, w: nw, h: 0.4, fontSize: 16, bold: true, color: K.mute });
    [['LuGitPullRequest', 'Чужди PR-и', 'кодът е готов; GitHub App на живо'], ['LuGlobe', 'Онлайн', 'в кода; чака сървър и домейн'], ['LuLaptop', 'Windows и Linux', 'днес десктопът е за macOS'], ['LuMoon', 'Нощен режим', 'вечер задачите, сутрин присъдите']].forEach(([ic1, t, d], i) => {
      const y = ay + 0.45 + i * 0.85;
      icon(s, ic1, K.accent, nx, y + 0.05, 0.38);
      T(s, t, { x: nx + 0.5, y, w: nw - 0.5, h: 0.36, fontSize: 16, bold: true, valign: 'middle' });
      T(s, d, { x: nx + 0.5, y: y + 0.36, w: nw - 0.5, h: 0.4, fontSize: 13, color: K.mute, valign: 'top', lineSpacingMultiple: 1.0 });
    });
    SRC(s, 'Посока, не готови функции. Чуждите PR-и: packages/gate-github (external_pr); онлайн: docs/reports/E10-hosted.md. Промените в пазара: резервен слайд 11.', 6.45);
    s.addNotes(`[~35 с]
Накъде отива. Тази година Cursor стана Grok Build, Jules спира в края на месеца, Roo Code затвори. Агентите се сменят. Проверката остава.

Затова посоката на Harnova не е още един агент, а проверката за всеки агент: Claude Code, Codex, Copilot — или твоят собствен. Кодът влиза, излиза присъда.

Следващите стъпки: проверка на чужди pull request-и — кодът е готов, остава GitHub приложението на живо. Онлайн версия — написана, чака сървър и домейн. Windows и Linux. И нощен режим: вечер задачите, сутрин присъдите.

[→]`);
  }

  // ===================================================================================================================
  sec('Край');

  // ===== 10 · Thanks =====
  {
    const s = slide('CLOSE');
    s.addImage({ path: A('mark-glow.png'), x: W / 2 - 0.6, y: 0.35, w: 1.2, h: 1.2 });
    T(s, 'Благодаря', { x: 0, y: 1.55, w: W, h: 1.0, fontSize: 60, bold: true, align: 'center' });
    T(s, 'Не още един агент — проверката за всички.', { x: 0, y: 2.6, w: W, h: 0.6, fontSize: 26, bold: true, align: 'center' });
    s.addImage({ path: A('qr-github.png'), x: W / 2 - 1.15, y: 3.4, w: 2.3, h: 2.3 });
    T(s, '1617 комита, 3427+ автоматични теста, 707 записани решения, от 20.10.2026', { x: 0, y: 5.9, w: W, h: 0.4, fontSize: 15, color: K.mute, align: 'center' });
    T(s, 'Симеон Събев. Свободен софтуер, GPL-3.0-or-later. Числата: git и docs/status.md, 5.12.2026', { x: 0, y: 6.55, w: W, h: 0.35, fontSize: 12, color: K.faint, align: 'center' });
    s.addNotes(`[~12 с, после въпроси]
Агентите ще пишат все повече код, и ще се сменят. Harnova не се състезава с тях — прави така, че да можем да им вярваме. Благодаря! Кодът е свободен, QR кодът води към него. Въпроси?

[Резервните слайдове са след този: 11 — пазарът през 2026, 12 — как четем таблицата.]`);
  }

  // ===================================================================================================================
  sec('Резервни');

  // ===== 11 · The market moved in 2026 =====
  {
    const s = slide();
    title(s, 'Пазарът през 2026: сменя се бързо');
    const ev = [
      ['15.05', 'Roo Code', 'архивиран; екипът прави друго', K.bad],
      ['19.05', 'Gemini CLI', 'става Antigravity CLI; безплатното спира на 18.06', K.warn],
      ['14.08', 'Cursor', 'купен от SpaceX; вече е Grok Build', K.warn],
      ['28.10', 'Copilot', '„Copilot in the cloud“ за платените планове', K.ok],
      ['29.10', 'Jules', 'обявява край на 31.12; от 11.11 само за четене', K.bad],
    ];
    const y0 = 3.25, x1 = M + 1.1, x2 = W - M - 1.1, step = (x2 - x1) / (ev.length - 1);
    s.addShape(pres.shapes.LINE, { x: x1, y: y0, w: x2 - x1, h: 0, line: { color: K.lineStrong, width: 2 } });
    ev.forEach(([d, n, t, c], i) => {
      const cx = x1 + i * step;
      dot(s, cx - 0.14, y0 - 0.14, 0.28, c);
      T(s, d, { x: cx - 0.8, y: y0 - 0.85, w: 1.6, h: 0.4, fontSize: 16, bold: true, color: K.mute, align: 'center' });
      T(s, n, { x: cx - 1.1, y: y0 + 0.35, w: 2.2, h: 0.45, fontSize: 19, bold: true, align: 'center' });
      T(s, t, { x: cx - 1.1, y: y0 + 0.85, w: 2.2, h: 1.0, fontSize: 14, color: K.mute, align: 'center', lineSpacingMultiple: 1.0 });
    });
    panel(s, M, 5.35, W - 2 * M, 0.8, { fill: K.panel, line: K.line, r: 0.14 });
    T(s, 'Нова вълна: „харнес над харнесите“ — OpenHands Agent Canvas, Warp Oz и Goose пускат други агенти вътре в себе си. Harnova прави същото, но за да ги проверява.',
      { x: M + 0.3, y: 5.4, w: W - 2 * M - 0.6, h: 0.7, fontSize: 15, color: K.ink, valign: 'middle', lineSpacingMultiple: 1.05 });
    SRC(s, 'github.com/RooCodeInc/Roo-Code; developers.googleblog.com (19.05.2026); cursor.com/blog/joining-spacex (14.08.2026); docs.github.com (28.10.2026); jules.google/docs/changelog (29.10.2026).', 6.45);
    s.addNotes(`Само за тази година: Roo Code затвори през май. Gemini CLI стана Antigravity CLI. През август SpaceX купи Cursor и той вече се казва Grok Build. Jules спира на 31 декември. Ако залагаш на един харнес, рискуваш. Проверка, която не зависи от доставчика, остава.`);
  }

  // ===== 12 · How to read the table =====
  {
    const s = slide();
    title(s, 'Как четем таблицата');
    const steps = [
      ['LuBookOpen', 'Само официални страници', 'документация, промени по версии, README в GitHub — прочетени на 5.12.2026'],
      ['LuLink', 'Линк и дата', 'за всяка клетка; цитатите са до 15 думи'],
      ['LuCircleHelp', '„Не намерихме“ ≠ „няма“', 'празното кръгче значи, че документацията не го казва'],
      ['LuScale', 'Преценката е наша', 'позициите на картата и „отчасти“ са наша оценка'],
    ];
    const cw = (W - 2 * M - 3 * 0.3) / 4;
    steps.forEach(([ic1, t, d], i) => {
      const x = M + i * (cw + 0.3), y = 1.75;
      panel(s, x, y, cw, 2.8, { fill: K.panel, line: K.line, r: 0.16 });
      badge(s, ic1, K.accent, x + 0.6, y + 0.6, 0.75, { k: 0.5 });
      T(s, t, { x: x + 0.3, y: y + 1.1, w: cw - 0.45, h: 0.62, fontSize: 17, bold: true, valign: 'top', lineSpacingMultiple: 1.0 });
      T(s, d, { x: x + 0.3, y: y + 1.78, w: cw - 0.45, h: 0.95, fontSize: 14, color: K.mute, lineSpacingMultiple: 1.0 });
    });
    panel(s, M, 4.8, W - 2 * M, 1.4, { fill: K.panel, line: K.lineStrong, r: 0.16 });
    T(s, [
      { text: 'Не сравняваме бенчмаркове', options: { bold: true, breakLine: true } },
      { text: 'Не проверихме числата им и Harnova не е агент, който пише — тя пуска чужди агенти и проверява кода им. Сравняваме как се решава „готово“ и колко сигурно е около агента.', options: { color: K.mute } },
    ], { x: M + 0.3, y: 4.88, w: W - 2 * M - 0.6, h: 1.25, fontSize: 16, valign: 'middle', lineSpacingMultiple: 1.05 });
    SRC(s, 'Всички факти: ' + SOURCES + ' (три подагента, ≈ 150 заявки; двете изненади — Grok Build и Jules — проверени повторно с curl).', 6.45);
    s.addNotes(`Как е направена таблицата: само официални страници, прочетени днес, с линк за всяка клетка. Празното кръгче значи „документацията не го казва“, не „със сигурност го няма“. Позициите и „отчасти“ са моя преценка. Бенчмаркове не сравнявам: Harnova не пише кода, тя проверява кода на другите.`);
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
  const fixedCt = ct.replace(/<Override PartName="\/([^"]+)"[^>]*\/>/g, (m, part) => (zip.file(part) ? m : ''));
  zip.file('[Content_Types].xml', fixedCt);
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
  build(new pptxgen(), (n, c) => { need.set(n + '|' + c, [n, c]); return PIXEL; }, true);
  const cache = new Map();
  for (const [k, [n, c]] of need) cache.set(k, await renderIcon(n, c));
  const pres = new pptxgen();
  const count = build(pres, (n, c) => cache.get(n + '|' + c), false);
  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  await fixPackage(OUT);
  console.log('wrote', OUT, count, 'slides');
})();
