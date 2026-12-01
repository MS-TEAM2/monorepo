"use client";

import { motion, useReducedMotion } from "motion/react";

/**
 * 화면을 옮길 때마다 새로 그려지는 틀(template). 화면이 툭 바뀌지 않고 살짝 떠오르듯 나타난다.
 * transform 을 쓰면 안쪽 fixed 요소(지도 위 시트·버튼)의 기준이 바뀌므로 투명도만 움직인다.
 */
export default function Template({ children }: { children: React.ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className="flex flex-1 flex-col"
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.22, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}
