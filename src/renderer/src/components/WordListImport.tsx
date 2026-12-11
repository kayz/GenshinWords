import { useRef, useState } from 'react';
import type { WordListPreview } from '../../../shared/word-list-import';

export default function WordListImport({ disabled, onBusyChange, onImported }: {
  disabled: boolean; onBusyChange: (busy: boolean) => void; onImported: () => Promise<void>;
}) {
  const [preview, setPreview] = useState<WordListPreview | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [checking, setChecking] = useState(false);
  const lock = useRef(false);
  function message(reason: unknown) { return reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '') : '派蒙没能整理好，请再试一次。'; }
  async function choose() {
    if (disabled || lock.current) return;
    lock.current = true; onBusyChange(true); setChecking(true); setError(''); setNotice(''); setPreview(null);
    try {
      const result = await window.api.previewWordListImport();
      if (result) { setPreview(result); setName(result.suggestedName); }
    } catch (reason) { setError(message(reason)); }
    finally { lock.current = false; onBusyChange(false); setChecking(false); }
  }
  async function confirm() {
    if (disabled || lock.current || !preview) return;
    lock.current = true; onBusyChange(true); setError(''); setNotice('');
    try {
      const result = await window.api.importWordList(preview.token, name);
      setPreview(null);
      setNotice(`「${result.name}」${result.action === 'unchanged' ? '已导入，无需重复创建' : '已创建'}，共 ${result.count} 个词。${result.restartRequired ? '重新打开软件后，在首页选择这本词书就能学习啦。' : '回首页选择这本词书就能学习啦。'}`);
      await onImported();
    } catch (reason) { setError(message(reason)); }
    finally { lock.current = false; onBusyChange(false); }
  }
  return <section className="gw-panel cp-word-import" aria-labelledby="word-list-title">
    <h2 id="word-list-title">导入单词表</h2>
    <p>把想背的词交给派蒙，本地词库会帮你补上释义、发音和例句，再整理成一本独立词书。</p>
    <p className="gw-muted">支持 TXT、CSV、TSV，每行一个单词或短语，也可用逗号、分号、制表符分隔。只放单词，不要加标题或释义。保存为 UTF-8，最多 10,000 个词、1 MiB。</p>
    <button type="button" className="gw-btn" disabled={disabled} onClick={() => void choose()}>{checking ? '派蒙正在匹配…' : '选择单词表文件'}</button>
    {error ? <p className="gw-error" role="alert">{error}</p> : null}
    {notice ? <p className="cp-notice" role="status">{notice}</p> : null}
    {preview ? <div className="cp-word-preview">
      <label htmlFor="import-book-name">词书名称</label>
      <input id="import-book-name" className="gw-input" maxLength={80} value={name} disabled={disabled} onChange={event => setName(event.target.value)} />
      <p role="status">已读取 {preview.total} 项，匹配 {preview.matched.length} 个词，合并重复 {preview.duplicates} 项，未匹配 {preview.unmatched.length} 项。</p>
      {preview.matched.length ? <details open><summary>匹配的单词与释义</summary><div className="cp-word-results" tabIndex={0} aria-label="匹配的单词与释义">
        <table><thead><tr><th>导入单词</th><th>词库原词</th><th>中文释义</th></tr></thead><tbody>{preview.matched.map(word => <tr key={word.wordId}><td>{word.input}</td><td>{word.lemma}</td><td>{word.translation}</td></tr>)}</tbody></table>
      </div></details> : null}
      {preview.unmatched.length ? <details><summary>未匹配的词（{preview.unmatched.length}）</summary><p>这些词不会加入词书。可以检查拼写，修改词表后重新选择文件。</p><ul className="cp-word-results">{preview.unmatched.map(word => <li key={word.input}>{word.input}：{word.reason}</li>)}</ul></details> : null}
      <div className="gw-actions"><button className="gw-btn" type="button" disabled={disabled || !name.trim() || !preview.matched.length} onClick={() => void confirm()}>确认创建词书（{preview.matched.length} 词）</button><button className="gw-btn gw-btn-ghost" type="button" disabled={disabled} onClick={() => setPreview(null)}>取消</button></div>
    </div> : null}
  </section>;
}
