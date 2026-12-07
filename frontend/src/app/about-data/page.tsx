import type { Metadata } from "next";

import { AboutScreen } from "@/components/screens/about-screen";

export const metadata: Metadata = { title: "데이터 처리규정" };

export default function Page() {
  return <AboutScreen />;
}
