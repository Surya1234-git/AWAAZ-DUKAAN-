"use client";
import GovHelp from "@/components/commerce/GovHelp";
import { Back, useL } from "@/components/commerce/kit";

export default function GovernmentHelp() {
  const L = useL();
  return (
    <div className="space-y-4">
      <Back href="/buyer-protection" label={L("ख़रीदार सुरक्षा केंद्र", "Buyer Protection Centre")} />
      <h1 className="text-2xl font-bold">{L("सरकारी उपभोक्ता और साइबर मदद", "Government consumer and cybercrime help")}</h1>
      <p className="text-muted">{L("सही जगह तक पहुँचने के लिए आधिकारिक संपर्क। हम आपकी ओर से कोई शिकायत दर्ज नहीं करते; आप ख़ुद संपर्क करते हैं।", "Official contacts, so you can reach the right place. We do not file anything on your behalf. You contact them yourself.")}</p>
      <GovHelp />
    </div>
  );
}
