import type { Metadata } from "next";

import { MyReportAllScreen } from "@/components/screens/my-report-screen";

export const metadata: Metadata = { title: "계약서 검토 전체" };

export default function Page() {
  return <MyReportAllScreen kind="contracts" />;
}
