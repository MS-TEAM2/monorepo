import type { Metadata } from "next";

import { ContractReviewScreen } from "@/components/screens/contract-review-screen";

export const metadata: Metadata = { title: "계약 조건 확인" };

export default function ContractReviewPage() {
  return <ContractReviewScreen />;
}
