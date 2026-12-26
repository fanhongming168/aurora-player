'use strict';
const fs = require('fs');
const path = require('path');

const SUB_EXT = new Set(['srt', 'ass', 'ssa', 'vtt', 'sub', 'idx', 'sup', 'smi', 'lrc']);
const LANG_HINT = /(^|[.\-_ ])(zh|chi|chs|cht|zho|cn|sc|tc|en|eng|ja|jpn|jp|ko|kor|fr|fre|de|ger|es|spa|ru|rus)([.\-_ \]]|$)/i;

/** 自动匹配同目录外挂字幕：movie.srt / movie.zh.srt / movie.zh-Hans.ass 等。 */
function findSidecars(videoPath) {
  const dir = path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath)).toLowerCase();
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const ent of entries) {
    if (!ent.isFile()) continue;
    const ext = path.extname(ent.name).slice(1).toLowerCase();
    if (!SUB_EXT.has(ext)) continue;
    const name = ent.name.slice(0, -(ext.length + 1)).toLowerCase();
    if (name !== base && !(name.startsWith(base + '.') || name.startsWith(base + '_') || name.startsWith(base + '-'))) continue;
    const rest = name.slice(base.length);
    const lang = rest.replace(/^[._\- ]+/, '');
    let score = 0;
    if (ext === 'srt' || ext === 'ass') score += 10;
    if (/zh|chs|chi|sc|cn/i.test(lang)) score += 20;
    else if (/cht|tc|big5/i.test(lang)) score += 12;
    else if (LANG_HINT.test(lang)) score += 5;
    if (!lang) score += 4;
    const st = fs.statSync(path.join(dir, ent.name));
    out.push({ path: path.join(dir, ent.name), name: ent.name, ext, lang: lang || '', size: st.size, score });
  }
  out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return out;
}

/** 基于 BOM / UTF-8 严格解码的编码探测（用于界面提示，实际解码由 libass/mpv 处理）。 */
function detectEncoding(file) {
  let buf;
  try { buf = fs.readFileSync(file).subarray(0, 65536); } catch { return 'unknown'; }
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return 'utf-8';
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return 'utf-16le';
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) return 'utf-16be';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return 'utf-8';
  } catch {}
  // 常见中文编码统计：GB18030 能解码且出现常用汉字的比例更高则判为 GB18030，否则 Big5
  const score = (label) => {
    try {
      const txt = new TextDecoder(label, { fatal: false }).decode(buf);
      const common = (txt.match(/[的一是不了在人有我他这中大来上国个到说们为子和你地出道也时年得就那要下以生会自着去之过家学对可她里后小么心多天而能好都然没日于起还发成事只作当想看文无开手十用主行方又如前所本见经头面公同三已老从动两长知民样现分将外但身些与高意进把法此实回二理美点月明其种声全工己话儿者向情部正名定女问力机给等几很业最间新什打便位因重被走电四第门相次东政海口使教西再平真听世气信北少关并内加化由却代军产入先山五太水万市眼体别处总才场师书比住员九笑性通目华报立马命张活难神数件安表原车白应路期叫死常提感金何更反合放做系计或司利受光王果亲界及今京务制解各任至清物台象记边共风战干接它许八特觉望直服毛林题建南度统色字请交爱让认算论百吃义科怎元社术结六功指思非流每青管夫连远资队跟带花快条院变联言权往展该领传近留红治决周保达办运武半候七必城父强步完革深区即求品士转量空甚众技轻程告江语英基派满式李息写呢识极令黄德收脸钱党倒未持取设始版双历越史商千片容研像找友孩站广改议形委早房音火际则首单据导影失拿网香似斯专石若兵弟谁校读志飞观争究包组造落视济喜离虽坏兴切团马草笑母香]/g) || [])
        .length;
      return common;
    } catch { return -1; }
  };
  const gb = score('gb18030');
  const big5 = score('big5');
  if (gb < 0 && big5 < 0) return 'unknown';
  return gb >= big5 ? 'gb18030' : 'big5';
}

module.exports = { findSidecars, detectEncoding, SUB_EXT };
