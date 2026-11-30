import type { Metadata } from "next";

import { GuideScreen } from "@/components/screens/app-screens";

export const metadata: Metadata = { title: "체크리스트" };

export default function Page() {
  return <GuideScreen />;
}
