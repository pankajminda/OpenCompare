/// <reference lib="webworker" />

import { DiffAlgorithm, ImportanceRules, TextDiffRow } from '../engine/types';
import { CodeLanguage } from '../engine/syntax';
import { diffText } from '../engine/textDiff';

export interface TextDiffWorkerRequest {
  jobId: number;
  leftText: string;
  rightText: string;
  rules: ImportanceRules;
  algorithm: DiffAlgorithm;
  language: CodeLanguage;
  preserveIndentation: boolean;
}

export interface TextDiffWorkerResponse {
  jobId: number;
  allRows: TextDiffRow[];
  diffRowIds: number[];
  importantCount: number;
  unimportantCount: number;
  elapsedMs: number;
}

self.onmessage = (event: MessageEvent<TextDiffWorkerRequest>) => {
  const { jobId, leftText, rightText, rules, algorithm, language, preserveIndentation } = event.data;
  const t0 = performance.now();

  const allRows = diffText(leftText, rightText, rules, algorithm, language, preserveIndentation);
  const diffRowIds: number[] = [];
  let importantCount = 0;
  let unimportantCount = 0;

  for (let i = 0; i < allRows.length; i++) {
    const r = allRows[i];
    if (r.status !== 'equal') {
      diffRowIds.push(r.id);
      if (r.status === 'unimportant') unimportantCount++;
      else importantCount++;
    }
  }

  const resp: TextDiffWorkerResponse = {
    jobId,
    allRows,
    diffRowIds,
    importantCount,
    unimportantCount,
    elapsedMs: performance.now() - t0,
  };
  self.postMessage(resp);
};
