import {
  BookOpen,
  Calculator,
  ChartNoAxesCombined,
  Database,
  FileText,
  Landmark,
  MapIcon,
  SquareCheckBig,
  type LucideIcon,
} from "lucide-react";

import type { NavIconName } from "@/lib/navigation";
import { cn } from "@/lib/utils";

const ICONS: Record<NavIconName, LucideIcon> = {
  explore: MapIcon,
  diagnose: Calculator,
  contract: FileText,
  guide: BookOpen,
  policy: Landmark,
  data: Database,
};

/**
 * 앱(웹뷰)에서만 바꿔 쓰는 아이콘 (SCRUM-238 비교안). 웹 아이콘은 그대로 둔다.
 * - 창업 진단: 막대 + 추세선 — 상권 분석과 생존율 흐름
 * - 체크리스트: 네모 상자 안 체크 표시
 */
const APP_ICONS: Partial<Record<NavIconName, LucideIcon>> = {
  diagnose: ChartNoAxesCombined,
  guide: SquareCheckBig,
};

export function NavIcon({ name, className }: { name: NavIconName; className?: string }) {
  const Icon = ICONS[name];
  const AppIcon = APP_ICONS[name];
  if (!AppIcon) return <Icon className={className} aria-hidden="true" />;
  // 앱인지는 `<html data-app>`(app: 변형)로 가려 첫 화면부터 맞는 아이콘을 그린다
  return (
    <>
      <Icon className={cn(className, "app:hidden")} aria-hidden="true" />
      <AppIcon className={cn(className, "hidden app:block")} aria-hidden="true" />
    </>
  );
}
