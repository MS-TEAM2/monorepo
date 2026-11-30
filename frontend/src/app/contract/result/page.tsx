import type { Metadata } from "next";

import { ContractResultScreen } from "@/components/screens/contract-result-screen";

export const metadata: Metadata = { title: "계약 반영 결과" };

export default function ContractResultPage() {
  return <ContractResultScreen />;
}
