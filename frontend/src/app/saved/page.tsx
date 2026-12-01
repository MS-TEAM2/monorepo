import type { Metadata } from "next";

import { MyReportScreen } from "@/components/screens/my-report-screen";

export const metadata: Metadata = { title: "마이페이지" };

export default function Page() {
  return <MyReportScreen />;
}
