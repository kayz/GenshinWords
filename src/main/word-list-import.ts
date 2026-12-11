import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import type { WordListMatch, WordListPreview, WordListImportResult } from '../shared/word-list-import';
import { openContentDb, hasTable } from './content-db';
import { packContentDirectory } from './content-package-format';
import { previewContentPackageFile, importContentPackage, listContentPackages } from './content-package-store';

const MAX_BYTES = 1024 * 1024, MAX_WORDS = 10000;
const previews = new Map<string, { expires: number; preview: WordListPreview }>();
const normalize = (text: string) => text.normalize('NFKC').replace(/[’‘]/g, "'").trim().replace(/\s+/g, ' ').toLowerCase();
export function parseWordList(bytes: Buffer): string[] {
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error('词表须为不超过 1 MiB 的文本文件。');
  let text: string;
  try {
    text = bytes[0] === 0xff && bytes[1] === 0xfe
      ? new TextDecoder('utf-16le', { fatal: true }).decode(bytes.subarray(2))
      : new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch { throw new Error('请将词表保存为 UTF-8，或带 BOM 的 UTF-16 文本。'); }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text)) throw new Error('这个文件不是可读取的纯文本词表。');
  const words = text.replace(/^\uFEFF/u, '').split(/[\r\n,，;；\t]+/u).map(x => {
    const value = x.trim();
    return value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1).replace(/""/g, '"').trim() : value;
  }).filter(Boolean);
  if (!words.length || words.length > MAX_WORDS) throw new Error('词表须包含 1 至 10,000 个单词，每行一个，也可用逗号、分号或制表符分隔。');
  if (words.some(x => x.length > 120)) throw new Error('有条目超过 120 个字符，请确认文件只包含单词或短语。');
  return words;
}
function match(words: string[]) {
  const db = openContentDb(); if (!db) throw new Error('请先载入基础词库，再导入单词表。');
  const dictionary = new Map<string, Array<{ id: number; lemma: string; translation: string; phonetic: string; pos: string }>>();
  for (const word of db.prepare('SELECT id,lemma,translation,phonetic,pos FROM words ORDER BY id').all() as Array<{ id: number; lemma: string; translation: string; phonetic: string; pos: string }>) {
    const key = normalize(word.lemma), entries = dictionary.get(key) ?? []; entries.push(word); dictionary.set(key, entries);
  }
  const forms = hasTable(db, 'word_forms') ? db.prepare('SELECT w.id,w.lemma,w.translation,w.phonetic,w.pos FROM word_forms f JOIN words w ON w.id=f.word_id WHERE f.form=? COLLATE NOCASE') : null;
  const matched: WordListMatch[] = [], unmatched: WordListPreview['unmatched'] = [];
  const seenInputs = new Set<string>(), seenWords = new Set<number>(); let duplicates = 0;
  for (const input of words) {
    const key = normalize(input);
    if (seenInputs.has(key)) { duplicates++; continue; } seenInputs.add(key);
    const candidates = dictionary.get(key) ?? (forms?.all(key) as Array<{ id: number; lemma: string; translation: string; phonetic: string; pos: string }> ?? []);
    const unique = [...new Map(candidates.map(w => [w.id, w])).values()];
    const word = unique[0];
    // Word packages reference canonical lemmas, so ambiguous canonical entries must also be rejected.
    if (unique.length !== 1 || dictionary.get(normalize(word.lemma))?.length !== 1) {
      unmatched.push({ input, reason: unique.length ? '匹配到多个词条，请改用明确的原词' : '本地词库未收录' }); continue;
    }
    if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M} '’‘.-]*$/u.test(word.lemma)) { unmatched.push({ input, reason: '此词条暂不支持加入词书' }); continue; }
    if (!word.translation?.trim()) { unmatched.push({ input, reason: '本地词条尚无释义' }); continue; }
    if (seenWords.has(word.id)) { duplicates++; continue; } seenWords.add(word.id);
    matched.push({ input, wordId: word.id, lemma: word.lemma, translation: word.translation, phonetic: word.phonetic || '', pos: word.pos || '' });
  }
  return { matched, unmatched, duplicates };
}
export async function previewWordListFile(file: string): Promise<WordListPreview> {
  if (!['.txt', '.csv', '.tsv'].includes(path.extname(file).toLowerCase())) throw new Error('请选择 TXT、CSV 或 TSV 单词表。');
  const handle = await fs.open(file, 'r'); let bytes: Buffer;
  try {
    const stat = await handle.stat(); if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('词表须为不超过 1 MiB 的普通文件。');
    // A bounded read also protects against a file growing after stat.
    const buffer = Buffer.alloc(MAX_BYTES + 1); let size = 0;
    while (size < buffer.length) { const read = await handle.read(buffer, size, buffer.length - size, null); if (!read.bytesRead) break; size += read.bytesRead; }
    bytes = buffer.subarray(0, size);
  } finally { await handle.close(); }
  const words = parseWordList(bytes), now = Date.now();
  for (const [key, entry] of previews) if (entry.expires < now) previews.delete(key);
  while (previews.size >= 8) previews.delete(previews.keys().next().value!);
  const preview = { token: randomUUID(), fileName: path.basename(file), suggestedName: path.basename(file, path.extname(file)).slice(0, 80), total: words.length, ...match(words) };
  previews.set(preview.token, { expires: now + 10 * 60 * 1000, preview });
  return preview;
}
export async function importWordList(token: string, name: string): Promise<WordListImportResult> {
  if (typeof token !== 'string' || typeof name !== 'string' || !name.trim() || name.trim().length > 80 || /[\u0000-\u001f]/u.test(name)) throw new Error('请填写 1 至 80 字的词书名称。');
  const entry = previews.get(token);
  if (!entry || entry.expires < Date.now()) { previews.delete(token); throw new Error('词表预览已过期，请重新选择文件。'); }
  const chosen = entry.preview.matched;
  if (!chosen.length) throw new Error('没有匹配到带释义的本地单词，暂时不能创建词书。');
  if (JSON.stringify(match(chosen.map(w => w.input)).matched) !== JSON.stringify(chosen)) throw new Error('基础词库已改变，请重新选择词表并核对匹配结果。');
  const title = name.trim(), lemmas = chosen.map(w => w.lemma);
  const digest = createHash('sha256').update(JSON.stringify({ title, lemmas })).digest('hex').slice(0, 24);
  const packageId = 'local.wordlist.' + digest;
  const existing = listContentPackages().find(p => p.id === packageId && p.status !== 'error');
  if (existing) { previews.delete(token); return { name: title, bookId: packageId + ':words', count: lemmas.length, action: 'unchanged', restartRequired: existing.status === 'pending' }; }
  previews.delete(token);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'gw-word-list-'));
  try {
    const author = path.join(temporary, 'author'); await fs.mkdir(author);
    await fs.writeFile(path.join(author, 'manifest.json'), JSON.stringify({ id: packageId, name: title, kind: 'words', version: '1.0.0', minAppVersion: '1.3.1', author: '本机导入', createdAt: new Date().toISOString().slice(0, 10), description: '由单词表创建，释义、发音与例句使用本地词库。' }), 'utf8');
    await fs.writeFile(path.join(author, 'data.json'), JSON.stringify({ books: [{ id: 'words', name: title, name_zh: title, description: '从本机词表导入', lemmas }] }), 'utf8');
    const file = path.join(temporary, 'words.gwwords'); await packContentDirectory(author, file);
    const preview = await previewContentPackageFile(file), result = await importContentPackage(preview.token);
    previews.delete(token);
    return { name: title, bookId: packageId + ':words', count: lemmas.length, action: result.action, restartRequired: result.restartRequired };
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}
