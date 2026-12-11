'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const Database = require('better-sqlite3');
const sharp = require('sharp');
const faceFocus = require('./reading-cover-focus.json');
const travelerCoverPaths = require('../src/shared/reading-traveler-covers.json');

const REGIONS = [
  { name: '蒙德', en: /\b(?:Mondstadt|Windrise|Springvale|Dawn Winery|Knights of Favonius|Stormterror'?s Lair)\b/gi, zh: /蒙德|风起地|清泉镇|晨曦酒庄|西风骑士团|风龙废墟/g, art: 'Version 1.4 Wallpaper.jpg' },
  { name: '璃月', en: /\b(?:Liyue|Jueyun|Chenyu Vale|Qingce|Qiaoying|Luhua Pool|Mt\. Lingmeng|The Chasm)\b/gi, zh: /璃月|绝云间|沉玉谷|轻策庄|翘英庄|渌华池|灵濛山|层岩巨渊/g, art: 'Version 4.4 Wallpaper 1.png' },
  { name: '稻妻', en: /\b(?:Inazuma|Narukami|Watatsumi|Tsurumi|Seirai|Yashiori|Tatarasuna|Enkanomiya)\b/gi, zh: /稻妻|鸣神岛|海祇岛|鹤观|清籁岛|八酝岛|踏鞴砂|渊下宫/g, art: 'Version 2.0 Wallpaper.jpg' },
  { name: '须弥', en: /\b(?:Sumeru|Akademiya|Gandharva Ville|Aaru Village|Apam Woods|Gurabad|Port Ormos|Avidya Forest)\b/gi, zh: /须弥|教令院|化城郭|阿如村|水天丛林|居尔城|奥摩斯港|道成林/g, art: 'Version 3.0 Wallpaper 1.png' },
  { name: '枫丹', en: /\b(?:Fontaine|Remuria|Meropide|Fleuve Cendre|Petrichor|Erinnyes|Narzissenkreuz)\b/gi, zh: /枫丹|雷穆利亚|梅洛彼得堡|灰河|佩特莉可|伊黎耶|水仙十字/g, art: 'Version 4.0 Wallpaper 1.png' },
  { name: '纳塔', en: /\b(?:Natlan|People of the Springs|Children of Echoes|Scions of the Canopy|Masters of the Night-Wind|Ochkanatlan|Toyac Springs)\b/gi, zh: /纳塔|流泉之众|回声之子|悬木人|烟谜主|奥奇卡纳塔|涌流地/g, art: 'Version 5.0 Wallpaper 1.png' },
  { name: '挪德卡莱', en: /\b(?:Nod-Krai|Nasha Town|Frostmoon Scions|Hiisi Island|Paha Isle)\b/gi, zh: /挪德卡莱|那夏镇|霜月之子|希汐岛|帕哈岛/g, art: 'Version Luna I Wallpaper 1.png' },
  { name: '至冬', en: /\b(?:Snezhnaya|Snezhnayan)\b/gi, zh: /至冬/g, art: 'Version 7.0 Wallpaper 1.png' },
];
const EDITORIAL = {
  'book:121287:121287:1065': 'Version 5.8 Wallpaper 1.png',
  'book:120553:120553:688': 'Version 4.1 Wallpaper 1.png',
  'book:120619:120619:812': 'Version 4.4 Wallpaper 1.png',
  'book:1006:100227:39': 'Version 4.4 Wallpaper 1.png',
  'book:1006:100226:38': 'Version 4.4 Wallpaper 1.png',
  'book:120336:120336:614': 'Version 3.7 Wallpaper 1.png',
  'quest:467:467:46702:task:1': 'Version 1.4 Wallpaper.jpg',
};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function findRegion(material, source) {
  const title = [material.title_en, source.title].join('\n');
  const placeInTitle = REGIONS.filter(region => [...title.matchAll(region.en), ...material.title_chs.matchAll(region.zh)].length);
  if (placeInTitle.length === 1) return placeInTitle[0];
  if (placeInTitle.length > 1) return undefined;
  const ranking = REGIONS.map(region => ({
    region, score: Math.max([...source.en.text.matchAll(region.en)].length, [...source.chs.text.matchAll(region.zh)].length),
  })).sort((a, b) => b.score - a.score);
  if (ranking[0].score >= 2 && ranking[0].score > ranking[1].score * 2) return ranking[0].region;
}

function findCharacter(row, character, portraits) {
  const desktop = character.get(row.character_id);
  const focalY = faceFocus[row.character_id]?.y ?? .35;
  if (desktop) return { file: desktop.file_path, sha256: desktop.sha256,
    sourceTitle: 'HoYoverse / Genshin Impact · ' + desktop.subject, sourceUrl: desktop.source_page || desktop.source_url,
    reason: '角色编号匹配', focus: focalY };
  const name = row.title_en === 'Traveler' ? 'Lumine' : row.title_en;
  const card = portraits.get(name.toLowerCase());
  if (card) return { file: 'images/' + card.image_path, sha256: card.sha256, sourceTitle: 'HoYoverse / Genshin Impact · ' + name,
    sourceUrl: card.source_page || card.source_url, reason: '角色立绘备选', focus: focalY };
}

function createCandidates(root) {
  const content = path.join(root, 'content');
  const manifest = JSON.parse(fs.readFileSync(path.join(content, 'images/art_manifest.json'), 'utf8'));
  const db = new Database(path.join(content, 'materials.db'), { readonly: true, fileMustExist: true });
  const material = db.prepare(`SELECT m.character_id, c.title_en, c.title_chs
    FROM materials m JOIN collections c ON c.id=m.parent_id WHERE m.id=?`);
  const character = db.prepare(`SELECT a.* FROM artwork a JOIN artwork_scopes s ON a.id=s.artwork_id
    WHERE s.scope_kind='character' AND s.scope_id=? AND a.kind='official_character_desktop' ORDER BY a.id LIMIT 1`);
  const files = new Map(manifest.assets.map(asset => [asset.filename, asset]));
  const portraits = new Map(manifest.speakers.filter(row => row.image_kind === 'portrait').map(row => [row.name.toLowerCase(), row]));
  function travelerCover(name, focus) {
    const portrait = portraits.get(name.toLowerCase());
    if (!portrait?.image_path) throw new Error('缺少书籍通用题图的旅行者立绘：' + name);
    return { file: 'images/' + portrait.image_path, sha256: portrait.sha256,
      sourceTitle: 'HoYoverse / Genshin Impact · ' + name, sourceUrl: portrait.source_page || portrait.source_url, focus };
  }
  const travelers = { aether: travelerCover('Aether', .285), lumine: travelerCover('Lumine', .275) };
  function landscape(asset, reason) {
    if (!asset?.image_path) return;
    return { file: 'images/' + asset.image_path, sha256: asset.sha256, sourceTitle: 'HoYoverse / Genshin Impact · ' + asset.filename,
      sourceUrl: asset.source_page || asset.source_url, reason, focus: .5 };
  }
  return {
    travelers,
    close: () => db.close(),
    choose(record, source) {
      const row = material.get(record.materialId);
      if (!row) throw new Error('缺少题图审核所需的原文元数据：' + record.materialId);
      if (row.character_id) {
        const result = findCharacter(row, character, portraits);
        if (!result) throw new Error('没有匹配到角色题图：' + row.title_en);
        return result;
      }
      const curated = landscape(files.get(EDITORIAL[record.materialId]), '原文主题人工配图');
      if (curated) return curated;
      const region = findRegion(row, source);
      const regional = region && landscape(files.get(region.art), region.name + '背景');
      return regional;
    },
  };
}

async function makeCover(root, candidate) {
  const content = path.join(root, 'content');
  const file = path.resolve(content, candidate.file);
  const real = fs.realpathSync(file);
  const relative = path.relative(fs.realpathSync(path.join(content, 'images')), real);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('题图必须位于本地图片目录：' + candidate.file);
  const bytes = fs.readFileSync(real);
  if (candidate.sha256 && sha(bytes) !== candidate.sha256) throw new Error('题图与素材清单校验值不同：' + candidate.file);
  const { width, height } = await sharp(bytes).metadata();
  if (!width || !height || width < 4) throw new Error('题图尺寸无效：' + candidate.file);
  const cropHeight = Math.min(height, Math.floor(width / 4)), cropWidth = cropHeight * 4;
  const top = Math.max(0, Math.min(height - cropHeight, Math.round(height * candidate.focus - cropHeight / 2)));
  return sharp(bytes).extract({ left: Math.floor((width - cropWidth) / 2), top, width: cropWidth, height: cropHeight })
    .resize(1200, 300).flatten({ background: '#e8ede6' }).webp({ quality: 84 }).toBuffer();
}

async function auditAndAssignCovers(root, data) {
  const candidates = createCandidates(root);
  const sources = new Map(data.sources.map(source => [source.id, source]));
  const byCandidate = new Map(), images = new Map(), report = [];
  try {
    const travelerImages = await Promise.all(Object.entries(candidates.travelers).map(async ([name, candidate]) => {
      const bytes = await makeCover(root, candidate);
      return {
        path: travelerCoverPaths[name], mimeType: 'image/webp', sha256: sha(bytes),
        sourceTitle: candidate.sourceTitle, sourceUrl: candidate.sourceUrl, dataBase64: bytes.toString('base64'),
      };
    }));
    for (const record of data.units) {
      const definition = record.definition;
      const candidate = candidates.choose(definition, sources.get(definition.materialId));
      if (!candidate) {
        const previousCover = definition.coverPath;
        definition.coverPath = travelerCoverPaths.lumine;
        definition.coverFocus = { x: .5, y: .5 };
        report.push({ unitId: definition.id, title: definition.title, sourceId: definition.materialId,
          level: definition.level, previousCover, cover: definition.coverPath, match: '旅行者通用题图',
          variants: Object.fromEntries(travelerImages.map(image => [image.path, image.sourceUrl])) });
        continue;
      }
      const key = JSON.stringify([candidate.file, candidate.focus, candidate.sourceUrl, candidate.sourceTitle]);
      let image = byCandidate.get(key);
      if (!image) {
        const bytes = await makeCover(root, candidate);
        const sha256 = sha(bytes);
        const identity = JSON.stringify([sha256, candidate.sourceTitle, candidate.sourceUrl]);
        image = images.get(identity) ?? {
          path: 'reading-headers/bundled/' + sha(identity) + '.webp',
          mimeType: 'image/webp', sha256, sourceTitle: candidate.sourceTitle,
          sourceUrl: candidate.sourceUrl, dataBase64: bytes.toString('base64'),
        };
        images.set(identity, image); byCandidate.set(key, image);
      }
      report.push({ unitId: definition.id, title: definition.title, sourceId: definition.materialId,
        level: definition.level, previousCover: definition.coverPath, cover: image.path,
        subject: image.sourceTitle, sourceFile: candidate.file, sourceUrl: image.sourceUrl, match: candidate.reason });
      definition.coverPath = image.path;
      definition.coverFocus = { x: .5, y: .5 };
    }
    return { images: [...images.values(), ...travelerImages], rows: report };
  } finally {
    candidates.close();
  }
}

module.exports = { auditAndAssignCovers };
