import { type Ref, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import { StyleSheet } from "react-native";
import { Camera, CommonResolutions, useCameraDevice, useFrameOutput, usePhotoOutput } from "react-native-vision-camera";
import { scheduleOnRN } from "react-native-worklets";

import {
  analyzeGrid,
  AutoCaptureTracker,
  type DetectState,
  GRID_COLS,
  gridMotion,
  guideRegion,
  sampleLuma,
} from "../lib/scan-detect";
import type { Rect, Size } from "../lib/scan-geometry";

/** 스캐너가 카메라 층에 시키는 일. 기본 카메라 층(expo-camera)도 같은 모양으로 맞춘다 */
export type CameraHandle = {
  /** 한 장 찍는다. 사진 크기는 모를 수 있어(파일의 EXIF 회전이 적용되기 전 값) 호출한 쪽이 파일에서 읽는다 */
  takePicture: () => Promise<{ uri: string }>;
  /** 자동 촬영을 잠근다(직접 찍었을 때). 종이가 사라졌다 다시 들어오면 풀린다 */
  lockAuto: () => void;
  /** 자동 촬영 잠금을 푼다(촬영 실패 때) */
  unlockAuto: () => void;
};

export type DetectInfo = { state: DetectState; progress: number };

/** 분석을 이 간격(ms)보다 자주 하지 않는다. 프레임 처리 스레드는 매 프레임 줄이기만 한다 */
const ANALYZE_INTERVAL_MS = 100;

/**
 * react-native-vision-camera 로 그리는 카메라 층. 미리보기와 사진, 그리고 자동 촬영용 프레임 분석을 맡는다 (SCRUM-386).
 * 프레임은 작은 밝기 격자로 줄여(`sampleLuma`, 프레임 처리 스레드) 앱 스레드로 넘기고, 테두리 안에 종이가 맞아 가만히 있으면
 * `onAutoCapture` 를 부른다. 판단 로직은 lib/scan-detect.ts 에 있다.
 * 이 파일은 네이티브 모듈이 있어야 불러올 수 있으므로 loadAutoCameraLayer 로만 가져온다.
 */
export function AutoCameraLayer({
  ref,
  torch,
  guide,
  screen,
  auto,
  paused,
  onReady,
  onDetect,
  onAutoCapture,
}: {
  ref: Ref<CameraHandle>;
  torch: boolean;
  /** 화면 좌표의 안내 테두리 */
  guide: Rect;
  screen: Size;
  /** 자동 촬영을 켰는지 */
  auto: boolean;
  /** 찍는 중이거나 더 찍을 수 없을 때 */
  paused: boolean;
  onReady: () => void;
  onDetect: (info: DetectInfo) => void;
  onAutoCapture: () => void;
}) {
  const device = useCameraDevice("back");
  const photoOutput = usePhotoOutput({
    targetResolution: CommonResolutions.UHD_4_3,
    qualityPrioritization: "balanced",
  });

  const tracker = useRef(new AutoCaptureTracker());
  const previous = useRef<{ cols: number; rows: number; data: number[] } | null>(null);
  const lastAnalyzed = useRef(0);
  const lastInfo = useRef<DetectInfo>({ state: "searching", progress: 0 });
  // 프레임 처리 스레드가 부르는 함수는 바뀌지 않게 두고, 최신 값은 ref 로 읽는다
  const latest = useRef({ guide, screen, auto, paused, onDetect, onAutoCapture });
  useEffect(() => {
    latest.current = { guide, screen, auto, paused, onDetect, onAutoCapture };
  }, [guide, screen, auto, paused, onDetect, onAutoCapture]);

  const handleGrid = useCallback((data: number[], cols: number, rows: number) => {
    const now = Date.now();
    if (now - lastAnalyzed.current < ANALYZE_INTERVAL_MS) return;
    lastAnalyzed.current = now;
    const {
      guide: frame,
      screen: view,
      auto: enabled,
      paused: stopped,
      onDetect: notify,
      onAutoCapture: fire,
    } = latest.current;
    const grid = { cols, rows, data };
    const analysis = analyzeGrid(grid, guideRegion(frame, view, grid));
    const motion = gridMotion(previous.current, grid);
    previous.current = grid;
    const result = tracker.current.update(enabled && !stopped && analysis.state === "ready", motion, now);
    // 안내 표시는 바뀔 때만 알린다
    const progress = Math.round(result.progress * 10) / 10;
    if (analysis.state !== lastInfo.current.state || progress !== lastInfo.current.progress) {
      lastInfo.current = { state: analysis.state, progress };
      notify(lastInfo.current);
    }
    if (result.fire) fire();
  }, []);

  const frameOutput = useFrameOutput({
    pixelFormat: "yuv",
    targetResolution: CommonResolutions.VGA_4_3,
    // 프레임을 세로로 바로 세워 받는다. 화면의 테두리를 프레임 좌표로 옮기기 쉽다
    enablePhysicalBufferRotation: true,
    onFrame(frame) {
      "worklet";
      try {
        if (!frame.isPlanar) return;
        const plane = frame.getPlanes()[0];
        if (!plane) return;
        const width = plane.width;
        const height = plane.height;
        // 가로로 누운 프레임은 테두리 좌표와 맞지 않으므로 분석하지 않는다(자동 촬영이 꺼지고 직접 찍는다)
        if (width > height) return;
        const rows = Math.max(1, Math.round((GRID_COLS * height) / width));
        const data = sampleLuma(
          new Uint8Array(plane.getPixelBuffer()),
          width,
          height,
          plane.bytesPerRow,
          GRID_COLS,
          rows,
        );
        scheduleOnRN(handleGrid, data, GRID_COLS, rows);
      } finally {
        frame.dispose();
      }
    },
  });

  useImperativeHandle(
    ref,
    () => ({
      takePicture: async () => {
        const file = await photoOutput.capturePhotoToFile({ enableShutterSound: false }, {});
        return { uri: file.filePath.startsWith("file://") ? file.filePath : `file://${file.filePath}` };
      },
      lockAuto: () => tracker.current.lock(),
      unlockAuto: () => tracker.current.unlock(),
    }),
    [photoOutput],
  );

  if (!device) return null;
  return (
    <Camera
      style={StyleSheet.absoluteFill}
      device={device}
      isActive
      outputs={[photoOutput, frameOutput]}
      resizeMode="cover"
      torchMode={torch ? "on" : "off"}
      onPreviewStarted={onReady}
    />
  );
}
