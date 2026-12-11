'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { loadReadingPackageCore } = require('./reading-package-loader.cjs');
const { summary } = require('./reading-package.cjs');
const { auditAndAssignCovers } = require('./reading-cover-audit.cjs');

const core = loadReadingPackageCore();
const root = path.resolve(__dirname, '..');
const levels = ['entry', 'sh_zhongkao', 'gaokao', 'sh_gaokao', 'cet4', 'cet6', 'ielts', 'toefl'];

function read(name, id) {
  const file = path.join(root, 'content/reading', name + '.gwreading');
  if (!fs.existsSync(file)) throw new Error('缺少内置题库的制作输入：' + file);
  const pack = core.decodeReadingPackage(fs.readFileSync(file));
  if (pack.data.manifest.id !== id) throw new Error('题库输入的编号不匹配：' + file);
  return pack.data;
}

function merge(packs) {
  const [base] = packs;
  const units = [], sources = new Map(), legacyGroups = [];
  const unitIds = new Set();
  for (const pack of packs) {
    for (const source of pack.sources) {
      const existing = sources.get(source.id);
      if (existing && core.canonicalReadingPackageJson(existing) !== core.canonicalReadingPackageJson(source))
        throw new Error('同一原文编号的内容不同：' + source.id);
      sources.set(source.id, source);
    }
    for (const record of pack.units) {
      const definition = record.definition;
      if (unitIds.has(definition.id)) throw new Error('合并题库包含重复篇目：' + definition.id);
      unitIds.add(definition.id);
      units.push(record);
    }
    legacyGroups.push(...pack.legacyGroups);
  }
  return {
    ...base,
    manifest: {
      ...base.manifest,
      name: '原神英语阅读 · 完整题库',
      version: '1.3.1',
      createdAt: '2026-11-23',
      minAppVersion: '1.4.0',
      description: '覆盖八个级别的完整内置阅读题库，可离线使用。',
    },
    units, sources: [...sources.values()], images: [], legacyGroups,
  };
}

async function main() {
  const base = read('base', 'genshinwords.base');
  const supplements = levels.map(level => read('level-' + level, 'genshinwords.level.' + level.replaceAll('_', '-')));
  const data = merge([base, ...supplements]);
  const { images, rows } = await auditAndAssignCovers(root, data);
  data.images = images;
  const bytes = core.encodeReadingPackage(data);
  const valid = core.decodeReadingPackage(bytes);
  const directory = path.join(root, 'content/reading-bundled');
  const target = path.join(directory, 'base.gwreading');
  const temporary = path.join(directory, randomUUID() + '.tmp');
  fs.mkdirSync(directory, { recursive: true });
  try {
    fs.writeFileSync(temporary, bytes, { flag: 'wx' });
    fs.renameSync(temporary, target);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  const byMatch = {};
  for (const { match } of rows) byMatch[match] = (byMatch[match] ?? 0) + 1;
  fs.writeFileSync(path.join(directory, 'cover-audit.json'), JSON.stringify({ byMatch, rows }, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ ...summary(valid), bytes: bytes.length, output: target, coverMatches: byMatch }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
