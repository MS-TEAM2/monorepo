import type { Metadata } from "next";

import { SettingsScreen } from "@/components/screens/settings-screen";

export const metadata: Metadata = { title: "설정" };

export default function Page() {
  return <SettingsScreen />;
}
