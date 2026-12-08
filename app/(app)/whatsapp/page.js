"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import InboxWorkspace from "@/components/v2/InboxWorkspace";

export default function WhatsAppPage() {
  return (
    <Suspense fallback={<div className="v2-sub py-10 text-center">טוען...</div>}>
      <WhatsAppPageInner />
    </Suspense>
  );
}

function WhatsAppPageInner() {
  const searchParams = useSearchParams();
  return <InboxWorkspace openConversationId={searchParams.get("open")} openResidentId={searchParams.get("resident")} />;
}
