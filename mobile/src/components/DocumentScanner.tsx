import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { type ComponentRef, type ReactNode, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { BRAND } from "../lib/brand";
import { guideFrame, photoCrop, type Rect, scanResize } from "../lib/scan-geometry";
import type { ScanRequest } from "../lib/scan-session";
import type { CameraHandle, DetectInfo } from "./AutoCameraLayer";
import { loadAutoCameraLayer } from "./load-auto-camera-layer";

type Page = { uri: string; base64: string };

const TOP_BAR = 56;
/** 위 막대 아래 안내 문구 높이 */
const GUIDE_TEXT = 64;
const SHUTTER = 76;
const THUMB = 56;
const BOTTOM_GAP = 28;
const CORNER = 34;
const DIM = "rgba(12, 8, 6, 0.62)";

/**
 * 계약서 스캐너 (네이버 영수증 스캔 같은 촬영 화면).
 * 어둡게 가린 화면 가운데에 A4 안내 테두리를 두고, 모서리가 숨 쉬듯 움직이며 스캔 선이 위아래로 지나간다.
 * 찍으면 번쩍 하고 테두리 안만 잘라 낸 사진이 왼쪽 아래 묶음으로 날아간다. 여러 장을 찍고 `완료`로 웹에 넘긴다.
 * 결과는 bridge 계약(scanDocument)대로 JPEG base64 배열이다.
 *
 * 자동 촬영 (SCRUM-386): 카메라 층을 react-native-vision-camera(AutoCameraLayer)로 그리면 종이가 테두리에 맞은 채
 * 가만히 있을 때 자동으로 찍는다. 그 네이티브 모듈이 없는 환경(Expo Go, 이전 빌드)에서는 기존 expo-camera 로
 * 직접 촬영만 한다. 어느 쪽이든 촬영 버튼으로 직접 찍을 수 있고, 자동 촬영은 위 막대 버튼으로 끌 수 있다.
 */
export function DocumentScanner({ request, onFinish }: { request: ScanRequest; onFinish: (images: string[]) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const insets = useSafeAreaInsets();
  // 카메라 화면의 실제 크기. 안드로이드는 모달이 시스템 영역을 포함하는지가 기기마다 달라 창 크기(useWindowDimensions)와
  // 어긋날 수 있다. 어긋나면 안내 테두리와 잘라 내는 영역이 달라지므로, 그려진 크기를 재서 쓴다. 재기 전에는 창 크기
  const windowSize = useWindowDimensions();
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  const screen = measured ?? windowSize;
  const camera = useRef<ComponentRef<typeof CameraView>>(null);
  const autoCamera = useRef<CameraHandle>(null);
  // 자동 촬영용 카메라 층. 네이티브 모듈이 없으면 null(기존 카메라). 처음 한 번만 불러온다
  const [AutoLayer] = useState(loadAutoCameraLayer);
  const [autoOn, setAutoOn] = useState(true);
  const [detect, setDetect] = useState<DetectInfo>({ state: "searching", progress: 0 });
  const [ready, setReady] = useState(false);
  const [torch, setTorch] = useState(false);
  const [pages, setPages] = useState<Page[]>([]);
  const [busy, setBusy] = useState(false);
  const [captured, setCaptured] = useState(false);
  const [flying, setFlying] = useState<string | null>(null);

  const [flash] = useState(() => new Animated.Value(0));
  const [fly] = useState(() => new Animated.Value(0));
  const [pulse] = useState(() => new Animated.Value(0));
  const [sweep] = useState(() => new Animated.Value(0));
  const [shutterPress] = useState(() => new Animated.Value(0));
  const [badge] = useState(() => new Animated.Value(1));

  const top = insets.top + TOP_BAR + GUIDE_TEXT;
  const bottom = insets.bottom + BOTTOM_GAP + SHUTTER + 36;
  const frame = guideFrame(screen, { top, bottom });
  const rowCenterY = screen.height - insets.bottom - BOTTOM_GAP - SHUTTER / 2;
  const thumbCenter = { x: 28 + THUMB / 2, y: rowCenterY };
  const full = pages.length >= request.maxPages;

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) void requestPermission();
  }, [permission, requestPermission]);

  useEffect(() => {
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    const sweepLoop = Animated.loop(
      Animated.timing(sweep, { toValue: 1, duration: 2400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    );
    pulseLoop.start();
    sweepLoop.start();
    return () => {
      pulseLoop.stop();
      sweepLoop.stop();
    };
  }, [pulse, sweep]);

  /** 한 장 찍어 방향이 바로잡힌 파일과 크기를 돌려준다 */
  const takePhoto = async (): Promise<{ uri: string; width: number; height: number }> => {
    if (AutoLayer && autoCamera.current) {
      const { uri } = await autoCamera.current.takePicture();
      // 이 카메라는 사진 방향을 파일의 EXIF 에만 적는다. 한 번 다시 저장해 방향을 적용하고, 그 크기로 자를 영역을 계산한다
      const upright = await (
        await ImageManipulator.manipulate(uri).renderAsync()
      ).saveAsync({
        format: SaveFormat.JPEG,
        compress: 1,
      });
      return { uri: upright.uri, width: upright.width, height: upright.height };
    }
    if (!camera.current) throw new Error("카메라가 준비되지 않았어요.");
    const photo = await camera.current.takePictureAsync({ quality: 1 });
    return { uri: photo.uri, width: photo.width, height: photo.height };
  };

  const capture = async () => {
    if ((AutoLayer ? !autoCamera.current : !camera.current) || !ready || busy || full) return;
    setBusy(true);
    // 직접 찍든 자동으로 찍든, 같은 종이를 곧바로 또 찍지 않게 한다
    autoCamera.current?.lockAuto();
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    flash.setValue(1);
    Animated.timing(flash, {
      toValue: 0,
      duration: 380,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
    try {
      const photo = await takePhoto();
      const crop = photoCrop(frame, screen, { width: photo.width, height: photo.height });
      const context = ImageManipulator.manipulate(photo.uri).crop({
        originX: crop.x,
        originY: crop.y,
        width: crop.width,
        height: crop.height,
      });
      const resize = scanResize(crop);
      if (resize) context.resize(resize);
      const image = await (
        await context.renderAsync()
      ).saveAsync({
        base64: true,
        compress: request.quality / 100,
        format: SaveFormat.JPEG,
      });
      if (!image.base64) throw new Error("이미지를 읽지 못했어요.");
      const page = { uri: image.uri, base64: image.base64 };
      setCaptured(true);
      setTimeout(() => setCaptured(false), 450);
      // 찍은 장이 왼쪽 아래 묶음으로 날아간다
      setFlying(page.uri);
      fly.setValue(0);
      Animated.timing(fly, {
        toValue: 1,
        duration: 480,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: true,
      }).start(() => {
        setFlying(null);
        setPages((previous) => [...previous, page]);
        badge.setValue(1.5);
        Animated.spring(badge, { toValue: 1, damping: 9, stiffness: 260, useNativeDriver: true }).start();
      });
    } catch {
      autoCamera.current?.unlockAuto();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      Alert.alert("찍지 못했어요", "잠시 뒤 다시 찍어 주세요.");
    } finally {
      setBusy(false);
    }
  };

  const done = () => {
    if (pages.length === 0) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    onFinish(pages.map((page) => page.base64));
  };

  const close = () => {
    if (pages.length === 0) return onFinish([]);
    Alert.alert("스캔을 그만둘까요?", `찍은 ${pages.length}장은 올라가지 않아요.`, [
      { text: "계속 찍기", style: "cancel" },
      { text: "그만두기", style: "destructive", onPress: () => onFinish([]) },
    ]);
  };

  const retakeLast = () => {
    if (pages.length === 0) return;
    Alert.alert("마지막 장을 지울까요?", `${pages.length}쪽을 지우고 다시 찍을 수 있어요.`, [
      { text: "취소", style: "cancel" },
      { text: "지우기", style: "destructive", onPress: () => setPages((previous) => previous.slice(0, -1)) },
    ]);
  };

  if (!permission) return <View style={styles.black} />;
  if (!permission.granted) {
    return (
      <View style={[styles.black, styles.center, { padding: 32 }]}>
        <Text style={styles.permissionTitle}>카메라를 쓸 수 있게 해 주세요</Text>
        <Text style={styles.permissionBody}>계약서를 찍어 조건과 조항을 정리하는 데만 카메라를 써요.</Text>
        <Pressable
          style={styles.permissionButton}
          onPress={() => (permission.canAskAgain ? void requestPermission() : void Linking.openSettings())}
        >
          <Text style={styles.permissionButtonText}>{permission.canAskAgain ? "허용하기" : "설정 열기"}</Text>
        </Pressable>
        <Pressable onPress={() => onFinish([])} style={styles.permissionClose} hitSlop={8}>
          <Text style={styles.permissionCloseText}>닫기</Text>
        </Pressable>
      </View>
    );
  }

  // 자동 촬영 중에는 종이가 맞으면 모서리가 초록으로 바뀌고, 가만히 들면 곧 찍힌다
  const autoActive = Boolean(AutoLayer) && autoOn && !full;
  const aligned = autoActive && detect.state === "ready";
  const cornerColor = captured || aligned ? BRAND.success : BRAND.brand;
  const hint = full
    ? "완료를 눌러 올려 주세요"
    : !autoActive
      ? "그늘 없이 밝은 곳에서 찍으면 글자를 더 잘 읽어요"
      : aligned
        ? "그대로 가만히 들고 계세요. 곧 찍혀요"
        : detect.state === "dark"
          ? "조금 더 밝은 곳에서 찍어 주세요"
          : "종이 네 모서리를 테두리에 맞추면 자동으로 찍혀요";
  const sweepY = sweep.interpolate({ inputRange: [0, 1], outputRange: [-40, frame.height] });

  return (
    <View
      style={styles.black}
      onLayout={({ nativeEvent }) => {
        const { width, height } = nativeEvent.layout;
        if (width > 0 && height > 0 && (width !== measured?.width || height !== measured?.height)) {
          setMeasured({ width, height });
        }
      }}
    >
      {AutoLayer ? (
        <AutoLayer
          ref={autoCamera}
          torch={torch}
          guide={frame}
          screen={screen}
          auto={autoOn}
          paused={busy || full}
          onReady={() => setReady(true)}
          onDetect={setDetect}
          onAutoCapture={() => void capture()}
        />
      ) : (
        <CameraView
          ref={camera}
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          animateShutter={false}
          onCameraReady={() => setReady(true)}
        />
      )}

      {/* 테두리 밖을 어둡게 가린다 */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <View style={[styles.dim, { left: 0, right: 0, top: 0, height: frame.y }]} />
        <View style={[styles.dim, { left: 0, right: 0, top: frame.y + frame.height, bottom: 0 }]} />
        <View style={[styles.dim, { left: 0, width: frame.x, top: frame.y, height: frame.height }]} />
        <View style={[styles.dim, { right: 0, width: frame.x, top: frame.y, height: frame.height }]} />

        {/* 스캔 선 */}
        <View style={[styles.frameClip, frameStyle(frame)]}>
          <Animated.View style={[styles.sweep, { transform: [{ translateY: sweepY }] }]}>
            <View style={styles.sweepGlow} />
            <View style={styles.sweepLine} />
          </Animated.View>
        </View>

        {/* 숨 쉬는 모서리 */}
        <Animated.View
          style={[
            frameStyle(frame),
            {
              opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 0.7] }),
              transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.015] }) }],
            },
          ]}
        >
          {(["tl", "tr", "bl", "br"] as const).map((corner) => (
            <View key={corner} style={[styles.corner, CORNER_STYLE[corner], { borderColor: cornerColor }]} />
          ))}
        </Animated.View>

        {/* 안내 문구 */}
        <View style={[styles.guide, { top: insets.top + TOP_BAR }]}>
          <Text style={styles.guideTitle}>
            {full ? `${request.maxPages}장까지 찍었어요` : `계약서 ${pages.length + 1}쪽을 테두리에 맞춰 주세요`}
          </Text>
          <Text style={styles.guideHint}>{hint}</Text>
        </View>
      </View>

      {/* 찍을 때 번쩍 */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.flash, { opacity: flash }]} />

      {/* 찍은 장이 묶음으로 날아간다 */}
      {flying && (
        <Animated.Image
          source={{ uri: flying }}
          style={[
            frameStyle(frame),
            styles.flying,
            {
              transform: [
                {
                  translateX: fly.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, thumbCenter.x - (frame.x + frame.width / 2)],
                  }),
                },
                {
                  translateY: fly.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, thumbCenter.y - (frame.y + frame.height / 2)],
                  }),
                },
                { scale: fly.interpolate({ inputRange: [0, 1], outputRange: [1, THUMB / frame.height] }) },
              ],
            },
          ]}
        />
      )}

      {/* 위 막대: 닫기 · 제목 · 손전등 */}
      <View style={[styles.topBar, { top: insets.top }]}>
        <View style={styles.topSide}>
          <IconButton label="닫기" onPress={close}>
            <Path d="M6 6l12 12M18 6L6 18" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" />
          </IconButton>
        </View>
        <Text style={styles.topTitle}>계약서 스캔</Text>
        <View style={styles.topActions}>
          {AutoLayer && (
            <IconButton
              label={autoOn ? "자동 촬영 끄기" : "자동 촬영 켜기"}
              onPress={() => setAutoOn((on) => !on)}
              active={autoOn}
            >
              {/* 셔터 안의 A */}
              <Path
                d="M12 3a9 9 0 100 18 9 9 0 000-18zM8.5 16l3.5-8 3.5 8M9.8 13.5h4.4"
                fill="none"
                stroke={autoOn ? BRAND.foreground : "#fff"}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </IconButton>
          )}
          <IconButton
            label={torch ? "손전등 끄기" : "손전등 켜기"}
            onPress={() => setTorch((on) => !on)}
            active={torch}
          >
            <Path
              d="M13 2L5 13.5h6L10 22l9-12.5h-6L13 2z"
              fill={torch ? BRAND.foreground : "none"}
              stroke={torch ? BRAND.foreground : "#fff"}
              strokeWidth={2}
              strokeLinejoin="round"
            />
          </IconButton>
        </View>
      </View>

      {/* 아래 막대: 찍은 장 묶음 · 촬영 · 완료 */}
      <View style={[styles.bottomBar, { bottom: insets.bottom + BOTTOM_GAP }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={pages.length ? `찍은 ${pages.length}장, 마지막 장 지우기` : "찍은 장 없음"}
          onPress={retakeLast}
          style={styles.thumbSlot}
        >
          {pages.length > 0 ? (
            <>
              {pages.length > 1 && <View style={[styles.thumb, styles.thumbBehind]} />}
              <Animated.Image source={{ uri: pages[pages.length - 1]?.uri }} style={styles.thumb} />
              <Animated.View style={[styles.badge, { transform: [{ scale: badge }] }]}>
                <Text style={styles.badgeText}>{pages.length}</Text>
              </Animated.View>
            </>
          ) : (
            <View style={[styles.thumb, styles.thumbEmpty]} />
          )}
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="촬영"
          disabled={!ready || busy || full}
          onPress={() => void capture()}
          onPressIn={() => Animated.spring(shutterPress, { toValue: 1, useNativeDriver: true, speed: 40 }).start()}
          onPressOut={() => Animated.spring(shutterPress, { toValue: 0, useNativeDriver: true, speed: 20 }).start()}
        >
          <View style={[styles.shutterRing, (full || !ready) && { opacity: 0.4 }]}>
            <Animated.View
              style={[
                styles.shutterCore,
                { transform: [{ scale: shutterPress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.86] }) }] },
              ]}
            >
              {busy && <ActivityIndicator color={BRAND.brand} />}
            </Animated.View>
          </View>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${pages.length}장 올리기`}
          disabled={pages.length === 0 || busy}
          onPress={done}
          style={[styles.doneButton, pages.length === 0 && styles.doneDisabled]}
        >
          <Text style={[styles.doneText, pages.length === 0 && styles.doneTextDisabled]}>
            완료{pages.length > 0 ? ` ${pages.length}` : ""}
          </Text>
        </Pressable>
      </View>
      <Text style={[styles.pageCount, { bottom: insets.bottom + 6 }]}>
        {pages.length}/{request.maxPages}쪽 · 여러 장이면 찍은 순서가 쪽 순서예요
      </Text>
    </View>
  );
}

function IconButton({
  label,
  onPress,
  active = false,
  children,
}: {
  label: string;
  onPress: () => void;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={[styles.iconButton, active && styles.iconButtonActive]}
    >
      <Svg width={22} height={22} viewBox="0 0 24 24">
        {children}
      </Svg>
    </Pressable>
  );
}

const frameStyle = (frame: Rect) =>
  ({ position: "absolute", left: frame.x, top: frame.y, width: frame.width, height: frame.height }) as const;

const CORNER_STYLE = {
  tl: { left: -3, top: -3, borderLeftWidth: 4, borderTopWidth: 4, borderTopLeftRadius: 14 },
  tr: { right: -3, top: -3, borderRightWidth: 4, borderTopWidth: 4, borderTopRightRadius: 14 },
  bl: { left: -3, bottom: -3, borderLeftWidth: 4, borderBottomWidth: 4, borderBottomLeftRadius: 14 },
  br: { right: -3, bottom: -3, borderRightWidth: 4, borderBottomWidth: 4, borderBottomRightRadius: 14 },
} as const;

const styles = StyleSheet.create({
  black: { flex: 1, backgroundColor: "#000" },
  center: { alignItems: "center", justifyContent: "center" },
  dim: { position: "absolute", backgroundColor: DIM },
  frameClip: { overflow: "hidden", borderRadius: 8 },
  sweep: { position: "absolute", left: 0, right: 0, height: 42 },
  sweepGlow: { flex: 1, backgroundColor: "rgba(234, 88, 12, 0.14)" },
  sweepLine: {
    height: 2,
    backgroundColor: BRAND.brand300,
    shadowColor: BRAND.brand,
    shadowOpacity: 1,
    shadowRadius: 8,
  },
  corner: { position: "absolute", width: CORNER, height: CORNER },
  guide: {
    position: "absolute",
    left: 24,
    right: 24,
    height: GUIDE_TEXT,
    alignItems: "center",
    justifyContent: "center",
  },
  guideTitle: { color: "#fff", fontSize: 17, fontWeight: "800", textAlign: "center" },
  guideHint: { marginTop: 4, color: "rgba(255,255,255,0.75)", fontSize: 13, textAlign: "center" },
  flash: { backgroundColor: "#fff" },
  flying: { borderRadius: 8, borderWidth: 2, borderColor: "#fff" },
  topBar: {
    position: "absolute",
    left: 12,
    right: 12,
    height: TOP_BAR,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  topTitle: { color: "#fff", fontSize: 17, fontWeight: "800" },
  // 양쪽 폭을 같게 둬 제목이 가운데에 남는다
  topSide: { width: 96, alignItems: "flex-start" },
  topActions: { width: 96, flexDirection: "row", gap: 8, justifyContent: "flex-end" },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  iconButtonActive: { backgroundColor: "#ffd34d" },
  bottomBar: {
    position: "absolute",
    left: 28,
    right: 28,
    height: SHUTTER,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  thumbSlot: { width: THUMB, height: THUMB },
  thumb: {
    position: "absolute",
    width: THUMB,
    height: THUMB,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: "#fff",
    backgroundColor: "#222",
  },
  thumbBehind: { transform: [{ rotate: "-8deg" }, { translateX: -4 }], opacity: 0.6 },
  thumbEmpty: { borderStyle: "dashed", borderColor: "rgba(255,255,255,0.45)", backgroundColor: "transparent" },
  badge: {
    position: "absolute",
    top: -8,
    right: -8,
    minWidth: 24,
    height: 24,
    paddingHorizontal: 6,
    borderRadius: 12,
    backgroundColor: BRAND.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: "#fff", fontSize: 13, fontWeight: "800" },
  shutterRing: {
    width: SHUTTER,
    height: SHUTTER,
    borderRadius: SHUTTER / 2,
    borderWidth: 4,
    borderColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
  },
  shutterCore: {
    width: SHUTTER - 16,
    height: SHUTTER - 16,
    borderRadius: (SHUTTER - 16) / 2,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
  },
  doneButton: {
    minWidth: THUMB + 16,
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: BRAND.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  doneDisabled: { backgroundColor: "rgba(255,255,255,0.16)" },
  doneText: { color: "#fff", fontSize: 16, fontWeight: "800" },
  doneTextDisabled: { color: "rgba(255,255,255,0.5)" },
  pageCount: {
    position: "absolute",
    left: 0,
    right: 0,
    textAlign: "center",
    color: "rgba(255,255,255,0.6)",
    fontSize: 12,
  },
  permissionTitle: { color: "#fff", fontSize: 20, fontWeight: "800", textAlign: "center" },
  permissionBody: { marginTop: 8, color: "rgba(255,255,255,0.75)", fontSize: 15, textAlign: "center", lineHeight: 22 },
  permissionButton: {
    marginTop: 24,
    height: 50,
    paddingHorizontal: 28,
    borderRadius: 16,
    backgroundColor: BRAND.brand,
    justifyContent: "center",
  },
  permissionButtonText: { color: "#fff", fontSize: 16, fontWeight: "800" },
  permissionClose: { marginTop: 12, minHeight: 44, justifyContent: "center", paddingHorizontal: 16 },
  permissionCloseText: { color: "rgba(255,255,255,0.75)", fontSize: 15 },
});
