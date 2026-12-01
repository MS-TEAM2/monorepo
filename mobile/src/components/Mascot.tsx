import Svg, { Circle, Ellipse, G, Path, Rect } from "react-native-svg";

import { BRAND } from "../lib/brand";

const AWNING_STRIPES = [0, 1, 2, 3];

/**
 * 차양 지붕이 달린 작은 가게 마스코트. 웹 frontend/src/components/mascot.tsx 와 같은 모양이다.
 * part 로 몸통·얼굴을 따로 그려 스플래시에서 눈만 깜빡이게 한다.
 */
export function Mascot({ size, part = "all" }: { size: number; part?: "all" | "body" | "face" }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      {part !== "face" && <MascotBody />}
      {part !== "body" && <MascotFace />}
    </Svg>
  );
}

function MascotBody() {
  return (
    <G>
      <Ellipse cx={60} cy={110} rx={34} ry={5} fill={BRAND.ink200} />
      <Rect x={40} y={98} width={12} height={9} rx={4} fill={BRAND.foreground} />
      <Rect x={68} y={98} width={12} height={9} rx={4} fill={BRAND.foreground} />
      <Rect x={22} y={44} width={76} height={58} rx={16} strokeWidth={3} fill={BRAND.card} stroke={BRAND.foreground} />
      <Rect x={12} y={22} width={96} height={11} rx={5.5} fill={BRAND.primary} />
      {AWNING_STRIPES.map((i) => {
        const x = 14 + 23 * i;
        return (
          <Path
            key={i}
            d={`M ${x} 31 h 23 v 13 a 11.5 11.5 0 0 1 -23 0 Z`}
            fill={i % 2 === 0 ? BRAND.brand : BRAND.brand100}
          />
        );
      })}
      <Circle cx={37} cy={82} r={5} fill={BRAND.coralSoft} />
      <Circle cx={83} cy={82} r={5} fill={BRAND.coralSoft} />
    </G>
  );
}

function MascotFace() {
  return (
    <G>
      <Circle cx={46} cy={72} r={4} fill={BRAND.foreground} />
      <Circle cx={74} cy={72} r={4} fill={BRAND.foreground} />
      <Path d="M 52 83 q 8 7 16 0" strokeWidth={3} strokeLinecap="round" fill="none" stroke={BRAND.foreground} />
    </G>
  );
}
