import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  FlipHorizontal,
  Layers,
  MoveHorizontal,
  MoveVertical,
  Play,
  Square,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { SAMPLE_IMAGE_LEFT, SAMPLE_IMAGE_RIGHT } from '../engine/sampleData';

interface PictureCompareViewProps {
  initialLeftImage?: string;
  initialRightImage?: string;
  initialLeftName?: string;
  initialRightName?: string;
}

type DiffVisualMode = 'tolerance' | 'heatmap' | 'curtain' | 'onion';
type CurtainAxis = 'vertical' | 'horizontal';

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export const PictureCompareView: React.FC<PictureCompareViewProps> = ({
  initialLeftImage,
  initialRightImage,
  initialLeftName,
  initialRightName,
}) => {
  const [leftSrc, setLeftSrc] = useState(initialLeftImage ?? SAMPLE_IMAGE_LEFT);
  const [rightSrc, setRightSrc] = useState(initialRightImage ?? SAMPLE_IMAGE_RIGHT);
  const [leftName, setLeftName] = useState(initialLeftName ?? 'release-v2.3/assets/architecture.svg');
  const [rightName, setRightName] = useState(initialRightName ?? 'release-v2.4/assets/architecture.svg');
  const [mode, setMode] = useState<DiffVisualMode>('curtain');
  const [tolerance, setTolerance] = useState(18);
  const [curtainPos, setCurtainPos] = useState(50);
  const [curtainAxis, setCurtainAxis] = useState<CurtainAxis>('vertical');
  const [isDraggingCurtain, setIsDraggingCurtain] = useState(false);
  const [onionOpacity, setOnionOpacity] = useState(50);
  const [blinkActive, setBlinkActive] = useState(false);
  const [blinkPhase, setBlinkPhase] = useState<'left' | 'right'>('left');
  const [zoom, setZoom] = useState(100);
  const [flipH, setFlipH] = useState(false);
  const [dragOverSide, setDragOverSide] = useState<'left' | 'right' | null>(null);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);
  const [diffStats, setDiffStats] = useState<{
    width: number;
    height: number;
    diffPixels: number;
    diffPercent: number;
  } | null>(null);

  const diffCanvasRef = useRef<HTMLCanvasElement>(null);
  const curtainStageRef = useRef<HTMLDivElement>(null);
  const leftFileRef = useRef<HTMLInputElement>(null);
  const rightFileRef = useRef<HTMLInputElement>(null);

  // Blink / flicker interval for Onion Skin mode
  useEffect(() => {
    if (mode !== 'onion' || !blinkActive) return;
    const timer = window.setInterval(() => {
      setBlinkPhase((p) => (p === 'left' ? 'right' : 'left'));
    }, 550);
    return () => window.clearInterval(timer);
  }, [mode, blinkActive]);

  // Real pixel-by-pixel Canvas diff computation (always computes stats, draws canvas for tolerance/heatmap)
  useEffect(() => {
    let cancelled = false;

    Promise.all([loadImageElement(leftSrc), loadImageElement(rightSrc)])
      .then(([imgL, imgR]) => {
        if (cancelled) return;
        const w = Math.max(imgL.naturalWidth || 480, imgR.naturalWidth || 480);
        const h = Math.max(imgL.naturalHeight || 300, imgR.naturalHeight || 300);

        const cL = document.createElement('canvas');
        cL.width = w;
        cL.height = h;
        const ctxL = cL.getContext('2d');
        if (!ctxL) return;
        ctxL.drawImage(imgL, 0, 0, w, h);
        const dataL = ctxL.getImageData(0, 0, w, h).data;

        const cR = document.createElement('canvas');
        cR.width = w;
        cR.height = h;
        const ctxR = cR.getContext('2d');
        if (!ctxR) return;
        ctxR.drawImage(imgR, 0, 0, w, h);
        const dataR = ctxR.getImageData(0, 0, w, h).data;

        const outCanvas = diffCanvasRef.current;
        const outCtx = outCanvas ? outCanvas.getContext('2d') : null;
        const shouldDrawDiff =
          (mode === 'tolerance' || mode === 'heatmap') && outCanvas && outCtx;

        if (shouldDrawDiff) {
          outCanvas.width = w;
          outCanvas.height = h;
        }
        const outData = shouldDrawDiff ? outCtx.createImageData(w, h) : null;
        const out = outData ? outData.data : null;

        let diffPixels = 0;
        const totalPixels = w * h;

        for (let i = 0; i < dataL.length; i += 4) {
          const dr = Math.abs(dataL[i] - dataR[i]);
          const dg = Math.abs(dataL[i + 1] - dataR[i + 1]);
          const db = Math.abs(dataL[i + 2] - dataR[i + 2]);
          const delta = Math.max(dr, dg, db);

          if (delta > tolerance) {
            diffPixels++;
            if (out) {
              if (mode === 'heatmap') {
                const intensity = Math.min(255, delta * 2);
                out[i] = intensity;
                out[i + 1] = Math.max(0, 255 - intensity);
                out[i + 2] = 40;
                out[i + 3] = 255;
              } else {
                out[i] = 220;
                out[i + 1] = 38;
                out[i + 2] = 38;
                out[i + 3] = 255;
              }
            }
          } else if (out) {
            const gray = Math.round(dataL[i] * 0.299 + dataL[i + 1] * 0.587 + dataL[i + 2] * 0.114);
            const softened = Math.round(gray * 0.65 + 75);
            out[i] = softened;
            out[i + 1] = softened;
            out[i + 2] = softened;
            out[i + 3] = 255;
          }
        }

        if (shouldDrawDiff && outData) {
          outCtx.putImageData(outData, 0, 0);
        }

        setDiffStats({
          width: w,
          height: h,
          diffPixels,
          diffPercent: totalPixels > 0 ? (diffPixels / totalPixels) * 100 : 0,
        });
      })
      .catch(() => {
        if (!cancelled) setDiffStats(null);
      });

    return () => {
      cancelled = true;
    };
  }, [leftSrc, rightSrc, tolerance, mode]);

  const loadFileIntoSide = useCallback((side: 'left' | 'right', file: File) => {
    if (!file.type.startsWith('image/') && !/\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(file.name)) {
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result || '');
      if (side === 'left') {
        setLeftName(file.name);
        setLeftSrc(url);
      } else {
        setRightName(file.name);
        setRightSrc(url);
      }
    };
    reader.readAsDataURL(file);
  }, []);

  const handleLoadImage = (side: 'left' | 'right', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    loadFileIntoSide(side, file);
    e.target.value = '';
  };

  const handleDropImage = (side: 'left' | 'right', e: React.DragEvent) => {
    e.preventDefault();
    setDragOverSide(null);
    const file = e.dataTransfer.files?.[0];
    if (file) loadFileIntoSide(side, file);
  };

  const updateCurtainFromClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      const el = curtainStageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      if (curtainAxis === 'vertical') {
        let ratio = (clientX - rect.left) / rect.width;
        if (flipH) ratio = 1 - ratio;
        setCurtainPos(Math.round(Math.max(0, Math.min(100, ratio * 100))));
      } else {
        const ratio = (clientY - rect.top) / rect.height;
        setCurtainPos(Math.round(Math.max(0, Math.min(100, ratio * 100))));
      }
    },
    [curtainAxis, flipH]
  );

  const handleCurtainPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingCurtain(true);
    updateCurtainFromClientPoint(e.clientX, e.clientY);
  };

  const handleCurtainPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingCurtain) return;
    updateCurtainFromClientPoint(e.clientX, e.clientY);
  };

  const handleCurtainPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingCurtain) return;
    setIsDraggingCurtain(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleExportPng = async () => {
    try {
      const triggerDownload = (dataUrl: string, fileName: string) => {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      };

      const base = (leftName.split(/[\\/]/).pop() || 'picture').replace(/\.[^.]+$/, '');

      if ((mode === 'tolerance' || mode === 'heatmap') && diffCanvasRef.current) {
        triggerDownload(
          diffCanvasRef.current.toDataURL('image/png'),
          `${base}-${mode}-diff.png`
        );
      } else {
        const [imgL, imgR] = await Promise.all([
          loadImageElement(leftSrc),
          loadImageElement(rightSrc),
        ]);
        const w = Math.max(imgL.naturalWidth || 480, imgR.naturalWidth || 480);
        const h = Math.max(imgL.naturalHeight || 300, imgR.naturalHeight || 300);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        if (flipH) {
          ctx.translate(w, 0);
          ctx.scale(-1, 1);
        }

        if (mode === 'curtain') {
          ctx.drawImage(imgR, 0, 0, w, h);
          ctx.save();
          ctx.beginPath();
          if (curtainAxis === 'vertical') {
            ctx.rect(0, 0, (w * curtainPos) / 100, h);
          } else {
            ctx.rect(0, 0, w, (h * curtainPos) / 100);
          }
          ctx.clip();
          ctx.drawImage(imgL, 0, 0, w, h);
          ctx.restore();

          // Crisp divider line on exported wipe
          ctx.strokeStyle = '#2563eb';
          ctx.lineWidth = Math.max(2, Math.round(Math.min(w, h) * 0.004));
          ctx.beginPath();
          if (curtainAxis === 'vertical') {
            const x = (w * curtainPos) / 100;
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
          } else {
            const y = (h * curtainPos) / 100;
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
          }
          ctx.stroke();
        } else {
          // Onion skin crossfade
          const effectiveOpacity = blinkActive
            ? blinkPhase === 'right'
              ? 1
              : 0
            : onionOpacity / 100;
          ctx.drawImage(imgL, 0, 0, w, h);
          ctx.save();
          ctx.globalAlpha = effectiveOpacity;
          ctx.drawImage(imgR, 0, 0, w, h);
          ctx.restore();
        }

        triggerDownload(canvas.toDataURL('image/png'), `${base}-${mode}-compare.png`);
      }

      const msg = `Exported ${mode} PNG`;
      setExportFeedback(msg);
      setTimeout(() => setExportFeedback((prev) => (prev === msg ? null : prev)), 2500);
    } catch {
      setExportFeedback('Export failed');
      setTimeout(() => setExportFeedback(null), 2500);
    }
  };

  const effectiveOnionAlpha = blinkActive
    ? blinkPhase === 'right'
      ? 100
      : 0
    : onionOpacity;

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      <input
        ref={leftFileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleLoadImage('left', e)}
      />
      <input
        ref={rightFileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleLoadImage('right', e)}
      />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex items-center">
            <Layers className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <select
              aria-label="Picture diff mode"
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as DiffVisualMode);
                setBlinkActive(false);
              }}
              className="rounded border border-slate-300 bg-white py-1 pr-6 pl-7 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="curtain">Mode: Draggable Curtain</option>
              <option value="onion">Mode: Onion Skin Blend</option>
              <option value="tolerance">Mode: Tolerance Diff</option>
              <option value="heatmap">Mode: Range Heatmap</option>
            </select>
          </div>

          {(mode === 'tolerance' || mode === 'heatmap') && (
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="pic-tol" className="text-slate-600 dark:text-slate-400">
                RGB Tolerance:
              </label>
              <input
                id="pic-tol"
                type="range"
                min={0}
                max={120}
                value={tolerance}
                onChange={(e) => setTolerance(Number(e.target.value))}
                className="w-28 accent-blue-600"
              />
              <span className="w-7 font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                {tolerance}
              </span>
            </div>
          )}

          {mode === 'curtain' && (
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  setCurtainAxis((a) => (a === 'vertical' ? 'horizontal' : 'vertical'))
                }
                title="Switch between vertical and horizontal wipe"
                className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                {curtainAxis === 'vertical' ? (
                  <>
                    <MoveHorizontal className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    Vertical Wipe
                  </>
                ) : (
                  <>
                    <MoveVertical className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    Horizontal Wipe
                  </>
                )}
              </button>
              <input
                aria-label="Curtain split position"
                type="range"
                min={0}
                max={100}
                value={curtainPos}
                onChange={(e) => setCurtainPos(Number(e.target.value))}
                className="w-28 accent-blue-600"
              />
              <span className="w-9 font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                {curtainPos}%
              </span>
            </div>
          )}

          {mode === 'onion' && (
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="onion-slider" className="text-slate-600 dark:text-slate-400">
                Opacity:
              </label>
              <input
                id="onion-slider"
                type="range"
                min={0}
                max={100}
                disabled={blinkActive}
                value={onionOpacity}
                onChange={(e) => setOnionOpacity(Number(e.target.value))}
                className="w-28 accent-blue-600 disabled:opacity-40"
              />
              <span className="w-16 font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                {effectiveOnionAlpha}% Right
              </span>
              <button
                type="button"
                onClick={() => setBlinkActive((v) => !v)}
                title="Auto-alternate Left and Right images to spot subtle pixel shifts"
                className={`flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                  blinkActive
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                {blinkActive ? (
                  <>
                    <Square className="h-3 w-3" />
                    Stop Blink
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3" />
                    Blink
                  </>
                )}
              </button>
            </div>
          )}

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(50, z - 25))}
              className="rounded border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              title="Zoom out"
              aria-label="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(100)}
              title="Reset zoom to 100%"
              className="w-10 text-center font-mono text-xs text-slate-600 hover:text-blue-600 dark:text-slate-300 tabular-nums"
            >
              {zoom}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(200, z + 25))}
              className="rounded border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              title="Zoom in"
              aria-label="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setFlipH((f) => !f)}
              className={`ml-1 rounded border p-1 ${
                flipH
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
              title="Flip horizontal"
              aria-label="Flip horizontal"
            >
              <FlipHorizontal className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {diffStats && (
            <span className="text-slate-500 dark:text-slate-400 tabular-nums">
              {diffStats.width}×{diffStats.height}px ·{' '}
              <strong className="text-red-600 dark:text-red-400">
                {diffStats.diffPercent.toFixed(2)}% differ
              </strong>{' '}
              ({diffStats.diffPixels.toLocaleString()} px)
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleExportPng()}
            title="Export current visual comparison as PNG"
            className="flex items-center gap-1 rounded border border-blue-600 bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
          >
            {exportFeedback ? (
              <>
                <Check className="h-3 w-3" />
                {exportFeedback}
              </>
            ) : (
              <>
                <Download className="h-3 w-3" />
                Export PNG
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => leftFileRef.current?.click()}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <Upload className="h-3 w-3" />
            Left
          </button>
          <button
            type="button"
            onClick={() => rightFileRef.current?.click()}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <Upload className="h-3 w-3" />
            Right
          </button>
        </div>
      </div>

      {/* Interactive Comparison Stage + Side-by-Side Originals */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4">
        {/* Primary Visual Comparison Stage */}
        <div className="flex flex-col overflow-hidden rounded border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-800 dark:text-slate-300">
            <span>
              {mode === 'tolerance'
                ? 'Pixel Tolerance Output (Matching pixels in grayscale, mismatches in crimson)'
                : mode === 'heatmap'
                  ? 'RGB Range Heatmap (Intensity reflects channel difference)'
                  : mode === 'onion'
                    ? blinkActive
                      ? `Onion Skin Blink Mode (Showing ${blinkPhase === 'left' ? 'Left' : 'Right'})`
                      : `Onion Skin Crossfade (${100 - onionOpacity}% Left / ${onionOpacity}% Right)`
                    : 'Interactive Draggable Curtain (Drag directly across the image to compare Left vs Right)'}
            </span>
            {mode === 'curtain' && (
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                Split: {curtainPos}%
              </span>
            )}
          </div>

          <div className="flex min-h-[300px] items-center justify-center overflow-auto p-4">
            {mode === 'curtain' ? (
              <div
                ref={curtainStageRef}
                onPointerDown={handleCurtainPointerDown}
                onPointerMove={handleCurtainPointerMove}
                onPointerUp={handleCurtainPointerUp}
                onPointerCancel={handleCurtainPointerUp}
                className={`relative inline-block select-none overflow-hidden rounded border border-slate-300 bg-white shadow-xs dark:border-slate-700 ${
                  curtainAxis === 'vertical' ? 'cursor-ew-resize' : 'cursor-ns-resize'
                }`}
                style={{
                  transform: `scale(${zoom / 100}) scaleX(${flipH ? -1 : 1})`,
                  touchAction: 'none',
                }}
              >
                {/* Right Base Image */}
                <img
                  src={rightSrc}
                  alt="Right overlay"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  className="block max-h-[340px] object-contain pointer-events-none"
                />

                {/* Left Clipped Image */}
                <img
                  src={leftSrc}
                  alt="Left overlay"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  style={{
                    clipPath:
                      curtainAxis === 'vertical'
                        ? `inset(0 ${100 - curtainPos}% 0 0)`
                        : `inset(0 0 ${100 - curtainPos}% 0)`,
                  }}
                  className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                />

                {/* Draggable Divider Line & Handle */}
                {curtainAxis === 'vertical' ? (
                  <div
                    style={{ left: `${curtainPos}%` }}
                    className="pointer-events-none absolute inset-y-0 z-10 w-0.5 -translate-x-1/2 bg-blue-600 shadow-sm"
                  >
                    <div
                      style={{ transform: `translate(-50%, -50%) scaleX(${flipH ? -1 : 1})` }}
                      className="absolute top-1/2 left-1/2 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-blue-600 text-white shadow-md"
                    >
                      <MoveHorizontal className="h-3.5 w-3.5" />
                    </div>
                  </div>
                ) : (
                  <div
                    style={{ top: `${curtainPos}%` }}
                    className="pointer-events-none absolute inset-x-0 z-10 h-0.5 -translate-y-1/2 bg-blue-600 shadow-sm"
                  >
                    <div
                      style={{ transform: `translate(-50%, -50%) scaleX(${flipH ? -1 : 1})` }}
                      className="absolute top-1/2 left-1/2 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-blue-600 text-white shadow-md"
                    >
                      <MoveVertical className="h-3.5 w-3.5" />
                    </div>
                  </div>
                )}

                {/* Corner Side Labels */}
                <span
                  style={{ transform: `scaleX(${flipH ? -1 : 1})` }}
                  className="pointer-events-none absolute top-2 left-2 rounded bg-slate-900/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white"
                >
                  LEFT
                </span>
                <span
                  style={{ transform: `scaleX(${flipH ? -1 : 1})` }}
                  className="pointer-events-none absolute right-2 bottom-2 rounded bg-slate-900/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white"
                >
                  RIGHT
                </span>
              </div>
            ) : mode === 'onion' ? (
              <div
                className="relative inline-block overflow-hidden rounded border border-slate-300 bg-white shadow-xs dark:border-slate-700"
                style={{
                  transform: `scale(${zoom / 100}) scaleX(${flipH ? -1 : 1})`,
                }}
              >
                <img
                  src={leftSrc}
                  alt="Left base"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  className="block max-h-[340px] object-contain"
                />
                <img
                  src={rightSrc}
                  alt="Right onion skin overlay"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  style={{ opacity: effectiveOnionAlpha / 100 }}
                  className="pointer-events-none absolute inset-0 h-full w-full object-contain transition-opacity duration-100"
                />
              </div>
            ) : (
              <canvas
                ref={diffCanvasRef}
                style={{
                  transform: `scale(${zoom / 100}) scaleX(${flipH ? -1 : 1})`,
                }}
                className="max-h-[340px] rounded border border-slate-300 bg-white object-contain dark:border-slate-700"
              />
            )}
          </div>
        </div>

        {/* Bottom Row: Left & Right Originals with Drag & Drop */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverSide('left');
            }}
            onDragLeave={() => setDragOverSide((s) => (s === 'left' ? null : s))}
            onDrop={(e) => handleDropImage('left', e)}
            className={`flex flex-col overflow-hidden rounded border transition-colors ${
              dragOverSide === 'left'
                ? 'border-blue-500 bg-blue-50/40 ring-2 ring-blue-500/30 dark:bg-blue-950/30'
                : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900'
            }`}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-3 py-1.5 font-mono text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300">
              <span className="truncate">Left: {leftName}</span>
              <span className="ml-2 shrink-0 font-sans text-[10px] text-slate-400">
                Drop image here
              </span>
            </div>
            <div className="flex items-center justify-center overflow-auto p-4">
              <img
                src={leftSrc}
                alt={leftName}
                referrerPolicy="no-referrer"
                style={{
                  transform: `scale(${zoom / 100}) scaleX(${flipH ? -1 : 1})`,
                }}
                className="max-h-56 rounded border border-slate-200 bg-white object-contain transition-transform dark:border-slate-700"
              />
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverSide('right');
            }}
            onDragLeave={() => setDragOverSide((s) => (s === 'right' ? null : s))}
            onDrop={(e) => handleDropImage('right', e)}
            className={`flex flex-col overflow-hidden rounded border transition-colors ${
              dragOverSide === 'right'
                ? 'border-blue-500 bg-blue-50/40 ring-2 ring-blue-500/30 dark:bg-blue-950/30'
                : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900'
            }`}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-3 py-1.5 font-mono text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300">
              <span className="truncate">Right: {rightName}</span>
              <span className="ml-2 shrink-0 font-sans text-[10px] text-slate-400">
                Drop image here
              </span>
            </div>
            <div className="flex items-center justify-center overflow-auto p-4">
              <img
                src={rightSrc}
                alt={rightName}
                referrerPolicy="no-referrer"
                style={{
                  transform: `scale(${zoom / 100}) scaleX(${flipH ? -1 : 1})`,
                }}
                className="max-h-56 rounded border border-slate-200 bg-white object-contain transition-transform dark:border-slate-700"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
