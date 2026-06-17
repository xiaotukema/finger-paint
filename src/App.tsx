import { Camera, Circle, Eraser, Minus, MousePointer2, Square, VideoOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CameraHandTracker } from "./handTracking";
import {
  paintColors,
  shapeLabels,
  type BrushMode,
  type BrushShape,
  type HandControl,
  type PaintPoint,
  type PaintToolState,
  type TrackerState
} from "./types";

const defaultColor = "#ff7a00";
const brushSize = 18;
const defaultEraserSize = 64;
const minEraserSize = 46;
const maxEraserSize = 168;
const clearGestureCooldownMs = 1000;
const toolHitCooldownMs = 650;
const toolHitPadding = 34;
const toolDockVerticalPadding = 58;

const defaultTool: PaintToolState = {
  mode: "paint",
  color: defaultColor,
  shape: "line",
  size: brushSize,
  eraserSize: defaultEraserSize,
  isPainting: false,
  lastPoint: null
};

const defaultTracker: TrackerState = {
  status: "loading",
  hasHand: false
};

export default function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const paintRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const trackerRef = useRef<CameraHandTracker | null>(null);
  const toolRef = useRef<PaintToolState>(defaultTool);
  const colorButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const eraserButtonRef = useRef<HTMLButtonElement | null>(null);
  const clearButtonRef = useRef<HTMLButtonElement | null>(null);
  const lastClearGestureRef = useRef(0);
  const lastToolHitRef = useRef({ key: "", at: 0 });
  const pinchWasActiveRef = useRef(false);
  const lastActiveModeRef = useRef<Exclude<BrushMode, "idle">>("paint");

  const [tool, setTool] = useState(defaultTool);
  const [tracker, setTracker] = useState(defaultTracker);
  const [pointer, setPointer] = useState<PaintPoint | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  const updateTool = useCallback((next: Partial<PaintToolState>) => {
    toolRef.current = { ...toolRef.current, ...next };
    setTool(toolRef.current);
  }, []);

  const syncPaintCanvas = useCallback(() => {
    const canvas = paintRef.current;
    if (!canvas) return;

    const width = Math.max(1, Math.round(window.innerWidth * window.devicePixelRatio));
    const height = Math.max(1, Math.round(window.innerHeight * window.devicePixelRatio));
    if (canvas.width === width && canvas.height === height) return;

    const snapshot = document.createElement("canvas");
    snapshot.width = canvas.width;
    snapshot.height = canvas.height;
    const snapshotCtx = snapshot.getContext("2d");
    snapshotCtx?.drawImage(canvas, 0, 0);

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx?.setTransform(window.devicePixelRatio, 0, 0, window.devicePixelRatio, 0, 0);
    if (snapshot.width && snapshot.height && ctx) {
      ctx.drawImage(snapshot, 0, 0, window.innerWidth, window.innerHeight);
    }
  }, []);

  const getCanvasPoint = useCallback((point: PaintPoint) => {
    const canvas = paintRef.current;
    if (!canvas) return point;
    return {
      x: point.x * canvas.clientWidth,
      y: point.y * canvas.clientHeight
    };
  }, []);

  const mapVideoPointToViewport = useCallback((point: PaintPoint) => {
    const video = videoRef.current;
    if (!video?.videoWidth || !video.videoHeight) return point;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const videoAspect = video.videoWidth / video.videoHeight;
    const viewportAspect = viewportWidth / viewportHeight;
    let x = point.x;
    let y = point.y;

    if (videoAspect > viewportAspect) {
      const renderedWidth = viewportHeight * videoAspect;
      const cropX = (renderedWidth - viewportWidth) / 2;
      x = (point.x * renderedWidth - cropX) / viewportWidth;
    } else {
      const renderedHeight = viewportWidth / videoAspect;
      const cropY = (renderedHeight - viewportHeight) / 2;
      y = (point.y * renderedHeight - cropY) / viewportHeight;
    }

    return {
      x: Math.min(1, Math.max(0, x)),
      y: Math.min(1, Math.max(0, y))
    };
  }, []);

  const drawAt = useCallback(
    (point: PaintPoint) => {
      const canvas = paintRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) return;

      const current = getCanvasPoint(point);
      const currentTool = toolRef.current;
      if (currentTool.mode === "idle") return;

      const previous = currentTool.lastPoint ?? current;
      ctx.save();

      if (currentTool.mode === "erase") {
        ctx.globalCompositeOperation = "destination-out";
        ctx.lineWidth = currentTool.eraserSize;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(previous.x, previous.y);
        ctx.lineTo(current.x, current.y);
        ctx.stroke();
      } else if (currentTool.shape === "line") {
        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = currentTool.color;
        ctx.lineWidth = currentTool.size;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(previous.x, previous.y);
        ctx.lineTo(current.x, current.y);
        ctx.stroke();
      } else if (currentTool.shape === "rectangle") {
        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = currentTool.color;
        ctx.lineWidth = Math.max(5, currentTool.size * 0.42);
        ctx.strokeRect(current.x - currentTool.size, current.y - currentTool.size, currentTool.size * 2, currentTool.size * 2);
      } else {
        ctx.globalCompositeOperation = "source-over";
        ctx.strokeStyle = currentTool.color;
        ctx.lineWidth = Math.max(5, currentTool.size * 0.42);
        ctx.beginPath();
        ctx.arc(current.x, current.y, currentTool.size, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
      updateTool({ isPainting: true, lastPoint: current });
    },
    [getCanvasPoint, updateTool]
  );

  const stopPainting = useCallback(() => {
    if (!toolRef.current.isPainting && !toolRef.current.lastPoint) return;
    updateTool({ isPainting: false, lastPoint: null });
  }, [updateTool]);

  const togglePauseMode = useCallback(() => {
    const currentMode = toolRef.current.mode;
    if (currentMode === "idle") {
      updateTool({ mode: lastActiveModeRef.current, isPainting: false, lastPoint: null });
      return;
    }

    lastActiveModeRef.current = currentMode;
    updateTool({ mode: "idle", isPainting: false, lastPoint: null });
  }, [updateTool]);

  const selectColor = useCallback(
    (color: string) => {
      lastActiveModeRef.current = "paint";
      updateTool({ color, mode: "paint", isPainting: false, lastPoint: null });
    },
    [updateTool]
  );

  const selectEraser = useCallback(() => {
    lastActiveModeRef.current = "erase";
    updateTool({ mode: "erase", isPainting: false, lastPoint: null });
  }, [updateTool]);

  const clearPaint = useCallback(() => {
    const canvas = paintRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    stopPainting();
  }, [stopPainting]);

  const clearPaintFromGesture = useCallback(() => {
    const now = performance.now();
    if (now - lastClearGestureRef.current < clearGestureCooldownMs) return;
    lastClearGestureRef.current = now;
    clearPaint();
  }, [clearPaint]);

  const activateToolFromPoint = useCallback(
    (point: PaintPoint) => {
      const x = point.x * window.innerWidth;
      const y = point.y * window.innerHeight;
      const candidates: Array<{ key: string; element: HTMLElement | null; action: () => void }> = [
        ...paintColors.map((color) => ({
          key: `color:${color.value}`,
          element: colorButtonRefs.current.get(color.value) ?? null,
          action: () => selectColor(color.value)
        })),
        { key: "eraser", element: eraserButtonRef.current, action: selectEraser },
        { key: "clear", element: clearButtonRef.current, action: clearPaint }
      ];

      let bestHit: { key: string; action: () => void; distance: number } | null = null;
      for (const candidate of candidates) {
        if (!candidate.element) continue;

        const rect = candidate.element.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const withinX = x >= rect.left - toolHitPadding && x <= rect.right + toolHitPadding;
        const withinY = y >= rect.top - toolDockVerticalPadding && y <= rect.bottom + toolDockVerticalPadding;
        if (!withinX || !withinY) continue;

        const distance = Math.hypot((x - centerX) / Math.max(1, rect.width), (y - centerY) / Math.max(1, rect.height));
        if (!bestHit || distance < bestHit.distance) {
          bestHit = { key: candidate.key, action: candidate.action, distance };
        }
      }

      if (!bestHit) return false;

      const now = performance.now();
      if (bestHit.key !== lastToolHitRef.current.key || now - lastToolHitRef.current.at > toolHitCooldownMs) {
        lastToolHitRef.current = { key: bestHit.key, at: now };
        bestHit.action();
      }
      stopPainting();
      return true;
    },
    [clearPaint, selectColor, selectEraser, stopPainting]
  );

  const handleControl = useCallback(
    (control: HandControl) => {
      setTracker((current) => ({
        ...current,
        hasHand: control.hasHand
      }));
      const viewportPoint = mapVideoPointToViewport(control.point);
      const rawViewportPoint = mapVideoPointToViewport(control.rawPoint);
      setPointer(control.hasHand ? viewportPoint : null);

      if (control.hasHand) {
        const nextEraserSize = eraserSizeForHandScale(control.handScale);
        if (Math.abs(nextEraserSize - toolRef.current.eraserSize) > 2) {
          updateTool({ eraserSize: nextEraserSize });
        }
      }

      if (!control.hasHand || control.gesture === "none") {
        pinchWasActiveRef.current = false;
        stopPainting();
        return;
      }

      if (control.gesture === "pinch") {
        if (!pinchWasActiveRef.current) {
          togglePauseMode();
        }
        pinchWasActiveRef.current = true;
        stopPainting();
        return;
      }

      pinchWasActiveRef.current = false;

      if (control.gesture === "thumbsDown") {
        stopPainting();
        clearPaintFromGesture();
        return;
      }

      if (activateToolFromPoint(rawViewportPoint) || toolRef.current.mode === "idle") {
        stopPainting();
        return;
      }

      drawAt(viewportPoint);
    },
    [activateToolFromPoint, clearPaintFromGesture, drawAt, mapVideoPointToViewport, stopPainting, togglePauseMode, updateTool]
  );

  useEffect(() => {
    syncPaintCanvas();
    window.addEventListener("resize", syncPaintCanvas);
    return () => window.removeEventListener("resize", syncPaintCanvas);
  }, [syncPaintCanvas]);

  useEffect(() => {
    const video = videoRef.current;
    const overlay = overlayRef.current;
    if (!video || !overlay || trackerRef.current) return;

    let cancelled = false;
    const trackerInstance = new CameraHandTracker(video, overlay, {
      onCameraReady: () => {
        if (!cancelled) setCameraReady(true);
      },
      onControl: handleControl,
      onError: (message) => {
        if (!cancelled) {
          setTracker({ status: "error", hasHand: false, error: message });
        }
      },
      onReady: () => {
        if (!cancelled) {
          setTracker({ status: "ready", hasHand: false });
        }
      }
    });

    trackerRef.current = trackerInstance;
    trackerInstance.start().catch((error) => {
      if (!cancelled) {
        setTracker({
          status: "error",
          hasHand: false,
          error: error instanceof Error ? error.message : "摄像头启动失败"
        });
      }
    });

    return () => {
      cancelled = true;
      trackerInstance.stop();
      trackerRef.current = null;
    };
  }, [handleControl]);

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = event.currentTarget.getBoundingClientRect();
    drawAt({
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height
    });
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    drawAt({
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height
    });
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    stopPainting();
  };

  return (
    <main className="app-shell" aria-label="Finger Paint 摄像头手势黑板">
      <video ref={videoRef} className="camera-feed" playsInline muted autoPlay />
      <canvas
        ref={paintRef}
        className="paint-layer"
        aria-label="绘画画布"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      />
      <canvas ref={overlayRef} className="hand-overlay" aria-hidden="true" />

      <header className="status-panel" aria-label="手势状态">
        <div className={`status-light ${tracker.status === "ready" && tracker.hasHand ? "is-live" : ""}`} />
        <div>
          <strong>{statusTitle(tracker, cameraReady)}</strong>
          <span>{statusDetail(tracker, tool.mode, tool.shape)}</span>
        </div>
      </header>

      {pointer ? (
        <div
          className={`finger-cursor ${tool.mode === "erase" ? "is-eraser" : ""}`}
          style={{
            "--cursor-x": `${pointer.x * 100}%`,
            "--cursor-y": `${pointer.y * 100}%`,
            "--cursor-color": tool.mode === "erase" ? "#ffffff" : tool.color,
            "--cursor-size": `${tool.mode === "erase" ? tool.eraserSize : 30}px`
          } as React.CSSProperties}
        />
      ) : null}

      <section className="tool-dock" aria-label="绘画工具">
        <div className="color-row" aria-label="颜色选择">
          {paintColors.map((color) => (
            <button
              key={color.value}
              ref={(node) => {
                if (node) colorButtonRefs.current.set(color.value, node);
                else colorButtonRefs.current.delete(color.value);
              }}
              className={`color-button ${tool.mode === "paint" && tool.color === color.value ? "is-active" : ""}`}
              style={{ "--swatch": color.value, "--swatch-text": color.text } as React.CSSProperties}
              type="button"
              aria-label={`选择${color.name}`}
              onClick={() => selectColor(color.value)}
            >
              <span>{color.name}</span>
            </button>
          ))}
        </div>

        <div className="action-row" aria-label="模式控制">
          <button ref={eraserButtonRef} className={tool.mode === "erase" ? "tool-button is-active" : "tool-button"} type="button" onClick={selectEraser}>
            <Eraser size={22} />
            <span>{tool.mode === "erase" ? `橡皮擦 ${Math.round(tool.eraserSize)}` : "橡皮擦"}</span>
          </button>
          <button ref={clearButtonRef} className="tool-button" type="button" onClick={clearPaint}>
            <VideoOff size={22} />
            <span>清空</span>
          </button>
          <div className="shape-indicator" aria-label={`当前画笔形状：${shapeLabels[tool.shape]}`}>
            {shapeIcon(tool.shape)}
            <span>{shapeLabels[tool.shape]}</span>
          </div>
        </div>
      </section>

      <aside className="gesture-guide" aria-label="手势提示">
        <GuideItem icon={<MousePointer2 size={17} />} label="食指" text="绘画 / 擦除" />
        <GuideItem icon={<Minus size={17} />} label="捏合" text="停止落笔" />
        <GuideItem icon={<Camera size={17} />} label="拇指向下" text="清空画面" />
      </aside>
    </main>
  );
}

function statusTitle(tracker: TrackerState, cameraReady: boolean) {
  if (tracker.status === "error") return "摄像头不可用";
  if (tracker.status === "ready" && tracker.hasHand) return "手势已锁定";
  if (tracker.status === "ready") return "等待食指";
  return cameraReady ? "加载手势模型" : "请求摄像头";
}

function statusDetail(tracker: TrackerState, mode: BrushMode, shape: BrushShape) {
  if (tracker.error) return "可用鼠标拖动继续测试";
  if (mode === "idle") return "已暂停，点选颜色或橡皮擦重新开始";
  if (mode === "erase") return "橡皮擦会随手靠近镜头而变大";
  if (tracker.status === "ready") return `捏合暂停/恢复，拇指向下清屏：${shapeLabels[shape]}`;
  return "授权摄像头后即可在画面上涂画";
}

function eraserSizeForHandScale(handScale: number) {
  if (!handScale) return defaultEraserSize;
  return Math.round(Math.min(maxEraserSize, Math.max(minEraserSize, 42 + handScale * 230)));
}

function shapeIcon(shape: BrushShape) {
  if (shape === "rectangle") return <Square size={21} />;
  if (shape === "circle") return <Circle size={21} />;
  return <Minus size={23} />;
}

function GuideItem({ icon, label, text }: { icon: React.ReactNode; label: string; text: string }) {
  return (
    <div className="guide-item">
      {icon}
      <strong>{label}</strong>
      <span>{text}</span>
    </div>
  );
}
