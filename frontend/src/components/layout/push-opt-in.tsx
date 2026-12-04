"use client";

import { Bell } from "lucide-react";
import { useSyncExternalStore } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogIcon,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { markAskedForPush, registerPush } from "@/lib/push";
import { closePushOptIn, isPushOptInOpen, subscribePushOptIn } from "@/lib/push-prompt";

/**
 * 계약서를 올린 직후, 분석이 끝나면 푸시로 알려 드릴지 묻는다(iPhone 앱만). 한 번만 묻고,
 * 허용해도 거부해도 계약서 분석과 결과 확인은 똑같이 쓸 수 있다.
 */
export function PushOptIn() {
  const open = useSyncExternalStore(subscribePushOptIn, isPushOptInOpen, () => false);

  function dismiss() {
    markAskedForPush();
    closePushOptIn();
  }

  function accept() {
    dismiss();
    void registerPush({ prompt: true });
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && dismiss()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogIcon>
            <Bell />
          </AlertDialogIcon>
          <AlertDialogTitle>분석이 끝나면 알려 드릴까요?</AlertDialogTitle>
          <AlertDialogDescription>
            앱을 닫아 두어도 계약서 분석이 끝나면 알림으로 알려 드려요. 알림을 누르면 바로 결과를 확인할 수 있어요.
            1시간마다 오는 창업 알림도 함께 받을 수 있고, 마이페이지에서 끌 수 있어요.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>나중에</AlertDialogCancel>
          <AlertDialogAction onClick={accept}>알림 받기</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
