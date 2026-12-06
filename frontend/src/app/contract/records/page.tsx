import type { Metadata } from "next";

import { MyReportAllScreen } from "@/components/screens/my-report-screen";

export const metadata: Metadata = { title: "계약서 검토 전체" };

/** 계약서 탭의 `전체 보기`. 마이페이지의 계약서 검토 전체와 같은 화면이고 돌아가기만 계약서 검토로 간다 */
export default function Page() {
  return <MyReportAllScreen kind="contracts" back={{ href: "/contract", label: "계약서 검토" }} />;
}
