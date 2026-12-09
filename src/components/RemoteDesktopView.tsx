import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, MonitorOff } from 'lucide-react';
import type { DesktopFrame, DesktopInputEvent } from '../types/rmm';

interface RemoteDesktopViewProps {
  frame: DesktopFrame | null;
  quality: number;
  onChangeQuality: (q: number) => void;
  onSendInput: (ev: DesktopInputEvent) => void;
  onStopDesktop: () => void;
}

export const RemoteDesktopView: React.FC<RemoteDesktopViewProps> = ({
  frame,
  quality,
  onChangeQuality,
  onSendInput,
  onStopDesktop,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [frameCount, setFrameCount] = useState(0);
  const lastMoveSentRef = useRef(0);

  // Render incoming JPEG/WebP desktop frame onto HTML5 <canvas>
  useEffect(() => {
    if (!frame || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    img.onload = () => {
      if (canvas.width !== frame.width || canvas.height !== frame.height) {
        canvas.width = frame.width;
        canvas.height = frame.height;
      }
      ctx.drawImage(img, 0, 0, frame.width, frame.height);
      setFrameCount((c) => c + 1);
    };
    img.src = `data:${frame.format || 'image/jpeg'};base64,${frame.dataBase64}`;
  }, [frame]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const getNormalizedCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const now = performance.now();
    if (now - lastMoveSentRef.current < 32) return;
    lastMoveSentRef.current = now;
    const { x, y } = getNormalizedCoords(e);
    onSendInput({ kind: 'mousemove', x, y });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.currentTarget.focus();
    const { x, y } = getNormalizedCoords(e);
    onSendInput({ kind: 'mousedown', x, y, button: e.button });
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = getNormalizedCoords(e);
    onSendInput({ kind: 'mouseup', x, y, button: e.button });
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const { x, y } = getNormalizedCoords(e);
    onSendInput({ kind: 'wheel', x, y, deltaY: Math.round(e.deltaY) });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    onSendInput({
      kind: 'keydown',
      x: 0,
      y: 0,
      key: e.key,
      keyCode: e.keyCode,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
    });
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    onSendInput({
      kind: 'keyup',
      x: 0,
      y: 0,
      key: e.key,
      keyCode: e.keyCode,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
    });
  };

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void containerRef.current.requestFullscreen();
    }
  };

  return (
    <div ref={containerRef} className="flex h-full flex-col bg-[#080B11]">
      {/* Remote Desktop Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232D3F] bg-[#111827] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300 tabular-nums">
          <span className="font-medium text-slate-100">Session 1 Console Capture</span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="font-mono text-slate-400">
            {frame ? `${frame.width}×${frame.height}` : 'Awaiting first frame...'}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="font-mono text-slate-400">Frames: {frameCount}</span>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="rdp-quality" className="text-xs text-slate-400">
            JPEG Quality
          </label>
          <select
            id="rdp-quality"
            value={quality}
            onChange={(e) => onChangeQuality(Number(e.target.value))}
            className="rounded-md border border-[#232D3F] bg-[#0B0F17] px-2 py-1 font-mono text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
          >
            <option value={45}>45% (Low Bandwidth)</option>
            <option value={70}>70% (Balanced)</option>
            <option value={90}>90% (Sharp)</option>
          </select>

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="inline-flex items-center gap-1 rounded-md border border-[#232D3F] bg-[#0B0F17] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
          </button>

          <button
            type="button"
            onClick={onStopDesktop}
            className="inline-flex items-center gap-1.5 rounded-md border border-red-900/60 bg-red-950/40 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-950/80 whitespace-nowrap cursor-pointer"
          >
            <MonitorOff className="h-3.5 w-3.5" aria-hidden="true" />
            Stop Stream
          </button>
        </div>
      </div>

      {/* Interactive HTML5 Canvas Viewport */}
      <div className="flex-1 flex items-center justify-center p-3 overflow-auto">
        <div className="relative w-full max-w-[1280px] aspect-video rounded-md border border-[#232D3F] bg-black overflow-hidden">
          <canvas
            ref={canvasRef}
            data-testid="remote-desktop-canvas"
            tabIndex={0}
            aria-label="Remote Windows Session 1 Desktop Canvas — click to focus and send mouse or keyboard input"
            onMouseMove={handleMouseMove}
            onMouseDown={handleMouseDown}
            onMouseUp={handleMouseUp}
            onWheel={handleWheel}
            onKeyDown={handleKeyDown}
            onKeyUp={handleKeyUp}
            onContextMenu={(e) => e.preventDefault()}
            className="h-full w-full object-contain cursor-crosshair focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          />
          {!frame && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
              Starting Session 1 capture helper (WTSGetActiveConsoleSessionId)...
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
