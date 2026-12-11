export interface WordListMatch { input: string; wordId: number; lemma: string; translation: string; phonetic: string; pos: string }
export interface WordListPreview {
  token: string; fileName: string; suggestedName: string; total: number; duplicates: number;
  matched: WordListMatch[]; unmatched: Array<{ input: string; reason: string }>;
}
export interface WordListImportResult { name: string; bookId: string; count: number; action: 'installed' | 'upgraded' | 'unchanged'; restartRequired: boolean }
