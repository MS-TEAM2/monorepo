import type { ReactNode } from "react";

type MascotMood = "default" | "thinking" | "happy";

/**
 * 화면 맨 위 머리말. 제목과 한 줄 설명, 오른쪽 보조 버튼만 둔다.
 * 화면 이름은 하단 탭·헤더가 이미 알려 주므로 제목 위 작은 글(eyebrow)은 그리지 않고 화면 낭독기에만 읽힌다.
 * 마스코트는 머리말마다 반복하지 않고 빈 화면·결과처럼 감정이 필요한 곳에만 둔다.
 */
export function PageIntro({
  eyebrow,
  title,
  description,
  aside,
}: {
  /** 화면 낭독기에만 읽히는 화면 이름 */
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  /** 예전 호출 호환. 머리말에는 마스코트를 그리지 않는다 */
  mood?: MascotMood;
  aside?: ReactNode;
}) {
  return (
    <div className="flex items-end gap-3 pt-1">
      <div className="min-w-0 flex-1">
        {eyebrow && <p className="sr-only">{eyebrow}</p>}
        <h1 className="text-[26px] leading-tight font-extrabold tracking-[-0.03em] text-foreground">{title}</h1>
        {description && <p className="mt-1.5 text-[15px] leading-snug text-ink-500">{description}</p>}
      </div>
      {aside}
    </div>
  );
}
