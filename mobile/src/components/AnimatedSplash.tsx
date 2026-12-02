import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { BRAND } from "../lib/brand";
import { Mascot } from "./Mascot";

/** app.json expo-splash-screen 의 imageWidth 와 같아야 네이티브 스플래시에서 이어질 때 마스코트가 튀지 않는다 */
export const SPLASH_MASCOT_SIZE = 150;
/** 웹이 빨리 떠도 인사 애니메이션은 이만큼 보여 준다 */
const MIN_VISIBLE_MS = 1400;

/**
 * 앱을 켤 때 네이티브 스플래시(정지 그림)에 이어서 보이는 움직이는 스플래시.
 * 마스코트가 깡충 뛰고 눈을 깜빡이며, 이름과 한 줄 소개가 차례로 떠오른다. 웹을 다 불러오면(ready) 사라진다.
 */
export function AnimatedSplash({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const { width, height } = useWindowDimensions();
  const [shownAt] = useState(() => Date.now());
  const [hop] = useState(() => new Animated.Value(0));
  const [blink] = useState(() => new Animated.Value(1));
  const [title] = useState(() => new Animated.Value(0));
  const [tagline] = useState(() => new Animated.Value(0));
  const [dots] = useState(() => new Animated.Value(0));
  const [exit] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const hopLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(hop, { toValue: 1, duration: 260, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(hop, { toValue: 0, duration: 320, easing: Easing.bounce, useNativeDriver: true }),
        Animated.delay(500),
      ]),
    );
    const blinkLoop = Animated.loop(
      Animated.sequence([
        Animated.delay(700),
        Animated.timing(blink, { toValue: 0.1, duration: 70, useNativeDriver: true }),
        Animated.timing(blink, { toValue: 1, duration: 110, useNativeDriver: true }),
        Animated.delay(1600),
      ]),
    );
    const dotsLoop = Animated.loop(
      Animated.timing(dots, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true }),
    );
    hopLoop.start();
    blinkLoop.start();
    dotsLoop.start();
    Animated.stagger(160, [
      Animated.spring(title, { toValue: 1, damping: 14, stiffness: 140, useNativeDriver: true }),
      Animated.spring(tagline, { toValue: 1, damping: 14, stiffness: 140, useNativeDriver: true }),
    ]).start();
    return () => {
      hopLoop.stop();
      blinkLoop.stop();
      dotsLoop.stop();
    };
  }, [hop, blink, title, tagline, dots]);

  useEffect(() => {
    if (!ready) return;
    const wait = Math.max(0, MIN_VISIBLE_MS - (Date.now() - shownAt));
    const timer = setTimeout(() => {
      Animated.timing(exit, {
        toValue: 1,
        duration: 320,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start(({ finished }) => finished && onDone());
    }, wait);
    return () => clearTimeout(timer);
  }, [ready, shownAt, exit, onDone]);

  const top = height / 2 - SPLASH_MASCOT_SIZE / 2;
  const rise = (value: Animated.Value) => ({
    opacity: value,
    transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }],
  });

  return (
    <Animated.View
      pointerEvents={ready ? "none" : "auto"}
      // 네이티브 스플래시와 같은 자리에 같은 그림이 그려진 다음 숨겨야 깜빡이지 않는다
      onLayout={() => void SplashScreen.hideAsync().catch(() => {})}
      style={[
        StyleSheet.absoluteFill,
        styles.root,
        { opacity: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) },
      ]}
    >
      <Animated.View
        style={{
          position: "absolute",
          top,
          left: width / 2 - SPLASH_MASCOT_SIZE / 2,
          transform: [
            { translateY: hop.interpolate({ inputRange: [0, 1], outputRange: [0, -16] }) },
            { scaleY: hop.interpolate({ inputRange: [0, 0.2, 1], outputRange: [1, 0.94, 1.03] }) },
            { scale: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] }) },
          ],
        }}
      >
        <Mascot size={SPLASH_MASCOT_SIZE} part="body" />
        {/* 눈·입만 위아래로 접어 깜빡인다. 눈 높이(72/120)를 기준으로 접는다 */}
        <Animated.View
          style={[StyleSheet.absoluteFill, { transformOrigin: "50% 60%", transform: [{ scaleY: blink }] }]}
        >
          <Mascot size={SPLASH_MASCOT_SIZE} part="face" />
        </Animated.View>
      </Animated.View>

      <View style={[styles.copy, { top: top + SPLASH_MASCOT_SIZE + 20 }]}>
        <Animated.Text style={[styles.title, rise(title)]}>전지적 창업시점</Animated.Text>
        <Animated.Text style={[styles.tagline, rise(tagline)]}>서울 외식업 창업, 숫자로 먼저 확인해요</Animated.Text>
        <View style={styles.dots}>
          {[0, 1, 2].map((i) => (
            <Animated.View
              key={i}
              style={[
                styles.dot,
                {
                  opacity: dots.interpolate({
                    inputRange: [0, (i + 0.5) / 4, (i + 1.5) / 4, 1],
                    outputRange: [0.25, 1, 0.25, 0.25],
                    extrapolate: "clamp",
                  }),
                },
              ]}
            />
          ))}
        </View>
      </View>
      <Text style={styles.footer}>예비 창업자를 위한 상권·손익·계약서 확인</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: BRAND.background, zIndex: 10 },
  copy: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  title: { fontSize: 26, fontWeight: "800", color: BRAND.primary, letterSpacing: -0.5 },
  tagline: { marginTop: 6, fontSize: 15, fontWeight: "600", color: BRAND.ink500 },
  dots: { flexDirection: "row", gap: 6, marginTop: 22 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: BRAND.brand },
  footer: {
    position: "absolute",
    bottom: 48,
    left: 0,
    right: 0,
    textAlign: "center",
    fontSize: 12,
    color: BRAND.ink400,
  },
});
