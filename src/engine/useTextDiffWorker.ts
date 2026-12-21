import { useEffect, useMemo, useRef, useState } from 'react';
import { DiffAlgorithm, ImportanceRules, TextDiffRow } from './types';
import { CodeLanguage } from './syntax';
import { diffText } from './textDiff';
import type { TextDiffWorkerRequest, TextDiffWorkerResponse } from '../workers/textDiff.worker';

export interface TextDiffWorkerInput {
  leftText: string;
  rightText: string;
  rules: ImportanceRules;
  algorithm: DiffAlgorithm;
  language: CodeLanguage;
  preserveIndentation: boolean;
}

export interface TextDiffWorkerResult {
  allRows: TextDiffRow[];
  diffRowIds: number[];
  importantCount: number;
  unimportantCount: number;
  isComputing: boolean;
  lastComputeMs: number | null;
}

function computeSync(input: TextDiffWorkerInput) {
  const t0 = performance.now();
  const allRows = diffText(
    input.leftText,
    input.rightText,
    input.rules,
    input.algorithm,
    input.language,
    input.preserveIndentation
  );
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
  return {
    allRows,
    diffRowIds,
    importantCount,
    unimportantCount,
    elapsedMs: performance.now() - t0,
  };
}

/**
 * Offloads Myers/Patience line diffing to a persistent Web Worker with latest-job-wins
 * cancellation so large files (10k–100k+ lines) never stall UI interaction or editing.
 */
export function useTextDiffWorker(input: TextDiffWorkerInput): TextDiffWorkerResult {
  const { leftText, rightText, rules, algorithm, language, preserveIndentation } = input;

  // Instant first paint for small files (< 200 KB combined); large files defer immediately to worker
  const initialState = useMemo(() => {
    if (leftText.length + rightText.length < 200_000) {
      return computeSync(input);
    }
    return {
      allRows: [] as TextDiffRow[],
      diffRowIds: [] as number[],
      importantCount: 0,
      unimportantCount: 0,
      elapsedMs: 0,
    };
    // Intentionally compute initial paint once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [allRows, setAllRows] = useState<TextDiffRow[]>(initialState.allRows);
  const [diffRowIds, setDiffRowIds] = useState<number[]>(initialState.diffRowIds);
  const [importantCount, setImportantCount] = useState<number>(initialState.importantCount);
  const [unimportantCount, setUnimportantCount] = useState<number>(initialState.unimportantCount);
  const [isComputing, setIsComputing] = useState<boolean>(
    leftText.length + rightText.length >= 200_000
  );
  const [lastComputeMs, setLastComputeMs] = useState<number | null>(
    initialState.elapsedMs > 0 ? initialState.elapsedMs : null
  );

  const workerRef = useRef<Worker | null>(null);
  const workerFailedRef = useRef(false);
  const jobIdRef = useRef(0);
  const isFirstRunRef = useRef(true);

  useEffect(() => {
    if (typeof Worker === 'undefined') {
      workerFailedRef.current = true;
      return;
    }
    try {
      const worker = new Worker(
        new URL('../workers/textDiff.worker.ts', import.meta.url),
        { type: 'module' }
      );
      worker.onmessage = (event: MessageEvent<TextDiffWorkerResponse>) => {
        const msg = event.data;
        if (msg.jobId !== jobIdRef.current) return;
        setAllRows(msg.allRows);
        setDiffRowIds(msg.diffRowIds);
        setImportantCount(msg.importantCount);
        setUnimportantCount(msg.unimportantCount);
        setLastComputeMs(msg.elapsedMs);
        setIsComputing(false);
      };
      worker.onerror = () => {
        workerFailedRef.current = true;
        setIsComputing(false);
      };
      workerRef.current = worker;
      return () => {
        worker.terminate();
        workerRef.current = null;
      };
    } catch {
      workerFailedRef.current = true;
      return;
    }
  }, []);

  useEffect(() => {
    // Skip redundant worker round-trip on mount if small file was already computed synchronously
    if (isFirstRunRef.current) {
      isFirstRunRef.current = false;
      if (leftText.length + rightText.length < 200_000) {
        return;
      }
    }

    const nextJobId = ++jobIdRef.current;
    const worker = workerRef.current;

    if (!worker || workerFailedRef.current) {
      const res = computeSync({
        leftText,
        rightText,
        rules,
        algorithm,
        language,
        preserveIndentation,
      });
      setAllRows(res.allRows);
      setDiffRowIds(res.diffRowIds);
      setImportantCount(res.importantCount);
      setUnimportantCount(res.unimportantCount);
      setLastComputeMs(res.elapsedMs);
      setIsComputing(false);
      return;
    }

    setIsComputing(true);
    const req: TextDiffWorkerRequest = {
      jobId: nextJobId,
      leftText,
      rightText,
      rules,
      algorithm,
      language,
      preserveIndentation,
    };
    worker.postMessage(req);
  }, [leftText, rightText, rules, algorithm, language, preserveIndentation]);

  return {
    allRows,
    diffRowIds,
    importantCount,
    unimportantCount,
    isComputing,
    lastComputeMs,
  };
}
