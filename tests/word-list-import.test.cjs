const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { fixture } = require('./helpers/practice-fixture.cjs');

function setup(t) {
  const f = fixture(t, { bundledReadingPackagePath: null });
  const importer = f.context.load('word-list-import');
  const file = path.join(f.directory, '期中复习.txt');
  return { ...f, importer, file };
}
test('词表解析支持 UTF-8 BOM、UTF-16 BOM 和单列 CSV，拒绝二进制与超限内容', t => {
  const { importer } = setup(t);
  assert.deepEqual(importer.parseWordList(Buffer.from('\ufeffsword\r\n"ice cream",running;CAT\textra')), ['sword', 'ice cream', 'running', 'CAT', 'extra']);
  assert.deepEqual(importer.parseWordList(Buffer.concat([Buffer.from([255,254]), Buffer.from('sword\r\nart','utf16le')])), ['sword', 'art']);
  for (const bytes of [Buffer.from([255]), Buffer.from('a\0b'), Buffer.alloc(1024*1024+1), Buffer.from(' \n'), Buffer.from('a\n'.repeat(10001))]) assert.throws(() => importer.parseWordList(bytes));
});
test('仅匹配本地词条，词形归并、去重、未收录和空释义均提供真实结果', async t => {
  const f = setup(t);
  fs.writeFileSync(f.file, 'SWORD\nsword\nrunning\nrun\nice cream\nnotindictionary\nzyxword', 'utf8');
  const preview = await f.importer.previewWordListFile(f.file);
  assert.deepEqual(preview.matched.map(w=>[w.lemma,w.translation]), [['sword','剑'],['run','跑'],['ice cream','冰淇淋']]);
  assert.equal(preview.duplicates, 2); assert.equal(preview.unmatched.length, 2);
  const store=f.context.load('content-package-store');
  assert.equal(store.listContentPackages().some(p=>p.id.startsWith('local.wordlist.')),false,'预览不安装');
  const beforeRewards=f.rewards.getRewards().total;
  const result=await f.importer.importWordList(preview.token,'我的复习词书');
  assert.equal(result.count,3);assert.equal(result.restartRequired,true);
  await assert.rejects(f.importer.importWordList(preview.token,'我的复习词书'),/过期/);
  await store.activatePendingContentPackages();
  const words=f.content.getBookWords(result.bookId);assert.deepEqual(words.map(w=>w.lemma),['sword','run','ice cream']);
  assert.equal(f.rewards.getRewards().total,beforeRewards);assert.ok(f.content.listBooks().some(b=>b.id==='test'));
  const second=await f.importer.previewWordListFile(f.file);
  const duplicate=await f.importer.importWordList(second.token,'我的复习词书');
  assert.equal(duplicate.action,'unchanged');assert.equal(duplicate.bookId,result.bookId);assert.equal(duplicate.restartRequired,false);
});
test('匹配歧义、基础词库改变、无命中和非法名称均不能静默导入', async t=>{
  const f=setup(t);
  const db=new Database(f.contentPath);db.prepare('INSERT INTO word_forms VALUES(?,?)').run(3,'shared');db.prepare('INSERT INTO word_forms VALUES(?,?)').run(4,'shared');db.close();
  fs.writeFileSync(f.file,'shared\nunknown','utf8');
  const empty=await f.importer.previewWordListFile(f.file);assert.equal(empty.matched.length,0);assert.match(empty.unmatched[0].reason,/多个/);
  await assert.rejects(f.importer.importWordList(empty.token,'词书'),/没有匹配/);
  fs.writeFileSync(f.file,'sword','utf8');const preview=await f.importer.previewWordListFile(f.file);
  await assert.rejects(f.importer.importWordList(preview.token,''),/名称/);
  const changed=new Database(f.contentPath);changed.prepare('UPDATE words SET translation=? WHERE lemma=?').run('变化的释义','sword');changed.close();
  await assert.rejects(f.importer.importWordList(preview.token,'词书'),/词库已改变/);
});
