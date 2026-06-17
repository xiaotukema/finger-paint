import { FilesetResolver, HandLandmarker, type NormalizedLandmark } from "@mediapipe/tasks-vision";
import type { HandControl, HandGesture } from "./types";

type TrackerCallbacks = {
  onCameraReady: () => void;
  onControl: (control: HandControl) => void;
  onError: (message: string) => void;
  onReady: () => void;
};

const wasmUrl = "/mediapipe/wasm";
const modelUrl = "/mediapipe/models/hand_landmarker.task";

export class CameraHandTracker {
  private handLandmarker?: HandLandmarker;
  private rafId = 0;
  private lastVideoTime = -1;
  private smoothed = { x: 0.5, y: 0.5 };
  private readonly ctx: CanvasRenderingContext2D;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly overlay: HTMLCanvasElement,
    private readonly callbacks: TrackerCallbacks
  ) {
    const ctx = overlay.getContext("2d");
    if (!ctx) {
      throw new Error("Could not create hand overlay canvas context.");
    }
    this.ctx = ctx;
  }

  async start() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        facingMode: "user"
      }
    });

    this.video.srcObject = stream;
    await this.video.play();
    this.callbacks.onCameraReady();

    try {
      const vision = await FilesetResolver.forVisionTasks(wasmUrl);
      this.handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: modelUrl,
          delegate: "CPU"
        },
        runningMode: "VIDEO",
        numHands: 1
      });

      this.callbacks.onReady();
      this.tick();
    } catch (error) {
      console.error("Hand model initialization failed", error);
      this.callbacks.onError(error instanceof Error ? `手势模型失败：${error.message}` : "手势模型失败");
    }
  }

  stop() {
    cancelAnimationFrame(this.rafId);
    const stream = this.video.srcObject as MediaStream | null;
    stream?.getTracks().forEach((track) => track.stop());
    this.video.srcObject = null;
    this.handLandmarker?.close();
  }

  private tick = () => {
    this.rafId = requestAnimationFrame(this.tick);

    if (!this.handLandmarker || !this.video.videoWidth || this.video.currentTime === this.lastVideoTime) {
      return;
    }

    this.lastVideoTime = this.video.currentTime;
    this.syncOverlaySize();

    try {
      const result = this.handLandmarker.detectForVideo(this.video, performance.now());
      const landmarks = result.landmarks[0];
      this.draw(landmarks);

      if (!landmarks) {
        this.callbacks.onControl({
          point: this.smoothed,
          rawPoint: this.smoothed,
          gesture: "none",
          hasHand: false,
          handScale: 0
        });
        return;
      }

      const indexTip = landmarks[8];
      const x = 1 - indexTip.x;
      const y = indexTip.y;
      const rawPoint = { x, y };
      this.smoothed.x += (x - this.smoothed.x) * 0.42;
      this.smoothed.y += (y - this.smoothed.y) * 0.42;

      this.callbacks.onControl({
        point: this.smoothed,
        rawPoint,
        gesture: this.detectGesture(landmarks),
        hasHand: true,
        handScale: this.estimateHandScale(landmarks)
      });
    } catch (error) {
      this.callbacks.onError(error instanceof Error ? error.message : "手势追踪失败");
    }
  };

  private syncOverlaySize() {
    if (this.overlay.width !== this.video.videoWidth || this.overlay.height !== this.video.videoHeight) {
      this.overlay.width = this.video.videoWidth;
      this.overlay.height = this.video.videoHeight;
    }
  }

  private draw(landmarks?: NormalizedLandmark[]) {
    const { width, height } = this.overlay;
    this.ctx.clearRect(0, 0, width, height);
    if (!landmarks) return;

    const chains = [
      [0, 1, 2, 3, 4],
      [0, 5, 6, 7, 8],
      [0, 9, 10, 11, 12],
      [0, 13, 14, 15, 16],
      [0, 17, 18, 19, 20],
      [5, 9, 13, 17]
    ];

    this.ctx.lineWidth = 4;
    this.ctx.lineCap = "round";
    this.ctx.strokeStyle = "rgba(255, 255, 255, 0.58)";
    chains.forEach((chain) => {
      this.ctx.beginPath();
      chain.forEach((index, position) => {
        const point = landmarks[index];
        const x = (1 - point.x) * width;
        const y = point.y * height;
        if (position === 0) this.ctx.moveTo(x, y);
        else this.ctx.lineTo(x, y);
      });
      this.ctx.stroke();
    });

    this.ctx.fillStyle = "rgba(255, 122, 0, 0.95)";
    landmarks.forEach((point, index) => {
      const radius = index === 8 ? 9 : 4.5;
      this.ctx.beginPath();
      this.ctx.arc((1 - point.x) * width, point.y * height, radius, 0, Math.PI * 2);
      this.ctx.fill();
    });
  }

  private detectGesture(landmarks: NormalizedLandmark[]): HandGesture {
    const pinch = this.distance(landmarks[4], landmarks[8]) < 0.055;
    if (pinch) return "pinch";

    if (this.isThumbsDown(landmarks)) {
      return "thumbsDown";
    }

    return "point";
  }

  private distance(a: NormalizedLandmark, b: NormalizedLandmark) {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  }

  private distance2d(a: NormalizedLandmark, b: NormalizedLandmark) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private isThumbsDown(landmarks: NormalizedLandmark[]) {
    const thumbTip = landmarks[4];
    const thumbIp = landmarks[3];
    const wrist = landmarks[0];
    const indexTip = landmarks[8];
    const middleTip = landmarks[12];
    const ringTip = landmarks[16];
    const pinkyTip = landmarks[20];
    const curledFingers =
      this.distance2d(indexTip, wrist) < 0.34 &&
      this.distance2d(middleTip, wrist) < 0.35 &&
      this.distance2d(ringTip, wrist) < 0.35 &&
      this.distance2d(pinkyTip, wrist) < 0.36;

    return thumbTip.y > wrist.y + 0.16 && thumbTip.y > thumbIp.y + 0.035 && curledFingers;
  }

  private estimateHandScale(landmarks: NormalizedLandmark[]) {
    let minX = 1;
    let maxX = 0;
    let minY = 1;
    let maxY = 0;

    landmarks.forEach((point) => {
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    });

    return Math.max(maxX - minX, maxY - minY);
  }
}
