import React, { useEffect, useRef, useState } from 'react';
import { FlipHorizontal, Layers, Upload, ZoomIn, ZoomOut } from 'lucide-react';
import { SAMPLE_IMAGE_LEFT, SAMPLE_IMAGE_RIGHT } from '../engine/sampleData';

interface PictureCompareViewProps {
  initialLeftImage?: string;
  initialRightImage?: string;
  initialLeftName?: string;
  initialRightName?: string;
}

type DiffVisualMode = 'tolerance' | 'heatmap' | 'curtain';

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
  const [mode, setMode] = useState<DiffVisualMode>('tolerance');
  const [tolerance, setTolerance] = useState(18);
  const [curtainPos, setCurtainPos] = useState(50);
  const [zoom, setZoom] = useState(100);
  const [flipH, setFlipH] = useState(false);
  const [diffStats, setDiffStats] = useState<{
    width: number;
    height: number;
    diffPixels: number;
    diffPercent: number;
  } | null>(null);

  const diffCanvasRef = useRef<HTMLCanvasElement>(null);
  const leftFileRef = useRef<HTMLInputElement>(null);
  const rightFileRef = useRef<HTMLInputElement>(null);

  // Real pixel-by-pixel Canvas diff computation
  useEffect(() => {
    let cancelled = false;

    const loadImg = (src: string): Promise<HTMLImageElement> =>
      new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
      });

    Promise.all([loadImg(leftSrc), loadImg(rightSrc)])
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
        if (!outCanvas) return;
        outCanvas.width = w;
        outCanvas.height = h;
        const outCtx = outCanvas.getContext('2d');
        if (!outCtx) return;

        const outData = outCtx.createImageData(w, h);
        const out = outData.data;
        let diffPixels = 0;
        const totalPixels = w * h;

        for (let i = 0; i < dataL.length; i += 4) {
          const dr = Math.abs(dataL[i] - dataR[i]);
          const dg = Math.abs(dataL[i + 1] - dataR[i + 1]);
          const db = Math.abs(dataL[i + 2] - dataR[i + 2]);
          const delta = Math.max(dr, dg, db);

          if (delta > tolerance) {
            diffPixels++;
            if (mode === 'heatmap') {
              const intensity = Math.min(255, delta * 2);
              out[i] = intensity;
              out[i + 1] = Math.max(0, 255 - intensity);
              out[i + 2] = 40;
              out[i + 3] = 255;
            } else {
              // Tolerance mismatch highlight (crimson/magenta over grayscale)
              out[i] = 220;
              out[i + 1] = 38;
              out[i + 2] = 38;
              out[i + 3] = 255;
            }
          } else {
            // Matching pixel rendered in muted grayscale
            const gray = Math.round(dataL[i] * 0.299 + dataL[i + 1] * 0.587 + dataL[i + 2] * 0.114);
            const softened = Math.round(gray * 0.65 + 75);
            out[i] = softened;
            out[i + 1] = softened;
            out[i + 2] = softened;
            out[i + 3] = 255;
          }
        }

        outCtx.putImageData(outData, 0, 0);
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

  const handleLoadImage = (side: 'left' | 'right', e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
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
    e.target.value = '';
  };

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-950">
      <input ref={leftFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => handleLoadImage('left', e)} />
      <input ref={rightFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => handleLoadImage('right', e)} />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex items-center">
            <Layers className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <select
              aria-label="Picture diff mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as DiffVisualMode)}
              className="rounded border border-slate-300 bg-white py-1 pr-6 pl-7 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="tolerance">Mode: Tolerance Diff</option>
              <option value="heatmap">Mode: Range Heatmap</option>
              <option value="curtain">Mode: Blend Curtain</option>
            </select>
          </div>

          {mode !== 'curtain' ? (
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
          ) : (
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="curtain-slider" className="text-slate-600 dark:text-slate-400">
                Split Position:
              </label>
              <input
                id="curtain-slider"
                type="range"
                min={0}
                max={100}
                value={curtainPos}
                onChange={(e) => setCurtainPos(Number(e.target.value))}
                className="w-32 accent-blue-600"
              />
              <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                {curtainPos}%
              </span>
            </div>
          )}

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(50, z - 25))}
              className="rounded border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              title="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-10 text-center font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              {zoom}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(200, z + 25))}
              className="rounded border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              title="Zoom in"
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
            >
              <FlipHorizontal className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          {diffStats && (
            <span className="text-slate-500 dark:text-slate-400 tabular-nums">
              {diffStats.width}×{diffStats.height}px ·{' '}
              <strong className="text-red-600 dark:text-red-400">
                {diffStats.diffPercent.toFixed(2)}% pixels differ
              </strong>{' '}
              ({diffStats.diffPixels.toLocaleString()} px)
            </span>
          )}
          <button
            type="button"
            onClick={() => leftFileRef.current?.click()}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <Upload className="h-3 w-3" />
            Left Image
          </button>
          <button
            type="button"
            onClick={() => rightFileRef.current?.click()}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <Upload className="h-3 w-3" />
            Right Image
          </button>
        </div>
      </div>

      {/* Side-by-Side Originals + Bottom Visual Pixel Diff Canvas */}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto p-4 gap-4">
        {/* Top Row: Left & Right Images */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="flex flex-col overflow-hidden rounded border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-3 py-1.5 font-mono text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300">
              Left: {leftName}
            </div>
            <div className="flex items-center justify-center overflow-auto p-4">
              <img
                src={leftSrc}
                alt={leftName}
                referrerPolicy="no-referrer"
                style={{
                  transform: `scale(${zoom / 100}) scaleX(${flipH ? -1 : 1})`,
                }}
                className="max-h-64 rounded border border-slate-200 bg-white object-contain transition-transform dark:border-slate-700"
              />
            </div>
          </div>

          <div className="flex flex-col overflow-hidden rounded border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-3 py-1.5 font-mono text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300">
              Right: {rightName}
            </div>
            <div className="flex items-center justify-center overflow-auto p-4">
              <img
                src={rightSrc}
                alt={rightName}
                referrerPolicy="no-referrer"
                style={{
                  transform: `scale(${zoom / 100}) scaleX(${flipH ? -1 : 1})`,
                }}
                className="max-h-64 rounded border border-slate-200 bg-white object-contain transition-transform dark:border-slate-700"
              />
            </div>
          </div>
        </div>

        {/* Bottom Visual Comparison Stage */}
        <div className="flex flex-col overflow-hidden rounded border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-800 dark:text-slate-300">
            <span>
              {mode === 'tolerance'
                ? 'Pixel Tolerance Output (Matching pixels in grayscale, mismatches in crimson)'
                : mode === 'heatmap'
                  ? 'RGB Range Heatmap (Intensity reflects channel difference)'
                  : 'Interactive Curtain Blend (Drag slider above to wipe Left vs Right)'}
            </span>
          </div>
          <div className="flex min-h-[260px] items-center justify-center overflow-auto p-4">
            {mode === 'curtain' ? (
              <div
                className="relative inline-block overflow-hidden rounded border border-slate-300 bg-white dark:border-slate-700"
                style={{
                  transform: `scale(${zoom / 100}) scaleX(${flipH ? -1 : 1})`,
                }}
              >
                <img
                  src={rightSrc}
                  alt="Right overlay"
                  referrerPolicy="no-referrer"
                  className="block max-h-72 object-contain"
                />
                <div
                  className="absolute inset-y-0 left-0 overflow-hidden border-r-2 border-blue-600"
                  style={{ width: `${curtainPos}%` }}
                >
                  <img
                    src={leftSrc}
                    alt="Left overlay"
                    referrerPolicy="no-referrer"
                    className="block max-h-72 max-w-none object-contain"
                  />
                </div>
              </div>
            ) : (
              <canvas
                ref={diffCanvasRef}
                style={{
                  transform: `scale(${zoom / 100}) scaleX(${flipH ? -1 : 1})`,
                }}
                className="max-h-72 rounded border border-slate-300 bg-white object-contain dark:border-slate-700"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
