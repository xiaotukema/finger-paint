# Finger Paint 摄像头手势黑板 v1 技术方案

## 架构概览

项目使用 Vite + React + TypeScript。应用只在浏览器端运行，不依赖后端。页面由四层组成：

1. 摄像头 video 层，镜像显示用户画面。
2. 绘画 canvas 层，保存用户笔迹。
3. 手部 overlay canvas 层，显示识别骨架和指针。
4. UI 工具栏层，提供颜色、橡皮擦和状态反馈。

MediaPipe Tasks Vision 通过本地资源加载：

- `/mediapipe/wasm`
- `/mediapipe/models/hand_landmarker.task`

## 数据流

```
摄像头 video
  -> CameraHandTracker
  -> HandControl 坐标和手势
  -> App 绘画状态机
  -> draw / erase 到 paint canvas
  -> UI 状态反馈
```

## 关键类型

```ts
type BrushMode = "idle" | "paint" | "erase";
type BrushShape = "line" | "rectangle" | "circle";
type HandGesture = "none" | "point" | "pinch" | "thumbsDown";

type PaintToolState = {
  mode: BrushMode;
  color: string;
  shape: BrushShape;
  size: number;
  eraserSize: number;
  isPainting: boolean;
  lastPoint: PaintPoint | null;
};
```

`CameraHandTracker` 只负责摄像头、模型加载、landmark 平滑和手势分类。绘画组件负责 canvas 尺寸同步、工具命中检测、画笔/橡皮擦状态和鼠标 fallback。

## 手势规则

- 检测到手且未捏合/清屏：输出 `point`，允许绘画或擦除，避免食指角度变化造成断线。
- 拇指 + 食指距离低于阈值：输出 `pinch`。应用层只在捏合边沿触发暂停/恢复，避免持续捏合时每帧切换。
- 拇指向下且其余手指收拢：输出 `thumbsDown`，清空整张画面。
- 食指坐标进入底部按钮的扩展命中区时，选择最近按钮并切换颜色、橡皮擦或清空，不依赖真实 DOM click。
- 底部按钮命中使用原始指尖坐标，绘画使用平滑坐标，兼顾工具选择准确度和画线连续性。
- `handScale` 由手部 landmark 包围盒估算，用于把手离镜头远近映射为橡皮擦大小。

## 组件结构

- `App.tsx`：主界面、绘画状态、工具栏、鼠标 fallback。
- `handTracking.ts`：MediaPipe 摄像头手部追踪。
- `types.ts`：共享类型和颜色/形状常量。
- `styles.css`：全屏布局、工具栏和状态样式。

## 测试方案

- 运行 `npm run build` 验证 TypeScript 和 Vite 构建。
- 启动 `npm run dev -- --host 127.0.0.1`。
- 浏览器检查首页不空白、无框架错误 overlay。
- 摄像头环境手动验证：颜色选择、连续绘画、捏合暂停/恢复、橡皮擦、拇指向下清屏。
- 无摄像头环境验证鼠标 fallback：拖动画布绘画，点击颜色和橡皮擦按钮。

## 回滚方案

v1 是新建空仓库应用。若实现失败，可移除新增文档、源码、配置和 `public/mediapipe` 资源，仓库即可回到初始空状态。
