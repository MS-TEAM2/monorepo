import type { Metadata } from "next";

import { MyReportAllScreen } from "@/components/screens/my-report-screen";

export const metadata: Metadata = { title: "창업 진단 전체" };

export default function Page() {
  return <MyReportAllScreen kind="diagnoses" />;
}
