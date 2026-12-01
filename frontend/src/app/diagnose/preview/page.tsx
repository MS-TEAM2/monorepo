import type { Metadata } from "next";

import { DiagnosisPreviewScreen } from "@/components/screens/app-screens";

export const metadata: Metadata = { title: "진단 결과 미리보기" };

export default function Page() {
  return <DiagnosisPreviewScreen />;
}
