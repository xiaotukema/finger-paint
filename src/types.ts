export type BrushMode = "idle" | "paint" | "erase";
export type BrushShape = "line" | "rectangle" | "circle";
export type HandGesture = "none" | "point" | "pinch" | "thumbsDown";
export type TrackerStatus = "loading" | "ready" | "error";

export type PaintPoint = {
  x: number;
  y: number;
};

export type PaintToolState = {
  mode: BrushMode;
  color: string;
  shape: BrushShape;
  size: number;
  eraserSize: number;
  isPainting: boolean;
  lastPoint: PaintPoint | null;
};

export type HandControl = {
  point: PaintPoint;
  rawPoint: PaintPoint;
  gesture: HandGesture;
  hasHand: boolean;
  handScale: number;
};

export type TrackerState = {
  status: TrackerStatus;
  hasHand: boolean;
  error?: string;
};

export type PaintColor = {
  name: string;
  value: string;
  text: string;
};

export const paintColors: PaintColor[] = [
  { name: "黑", value: "#050505", text: "#ffffff" },
  { name: "白", value: "#ffffff", text: "#111111" },
  { name: "荧光橙", value: "#ff7a00", text: "#111111" },
  { name: "雾蓝", value: "#8fa6b2", text: "#111111" },
  { name: "鼠尾草", value: "#a8b39a", text: "#111111" },
  { name: "豆沙粉", value: "#c48f8f", text: "#111111" }
];

export const brushShapes: BrushShape[] = ["line", "rectangle", "circle"];

export const shapeLabels: Record<BrushShape, string> = {
  line: "线条",
  rectangle: "四边形",
  circle: "圆形"
};
