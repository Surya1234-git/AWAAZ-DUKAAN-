"use client";
import { OFFICIAL } from "@/lib/commerce/escalation";
import { useL } from "./kit";

const link = "inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm font-semibold";

/** The three escalation levels with official contact details. We point people to these channels; we never file on their behalf. */
export default function GovHelp({ highlight }: { highlight?: 1 | 2 | 3 }) {
  const L = useL();
  const ring = (n: number) => (highlight === n ? "border-clay ring-2 ring-clay/30" : "border-line");
  return (
    <div className="space-y-3">
      <div className={`rounded-2xl border bg-white p-4 ${ring(1)}`}>
        <div className="text-xs font-bold uppercase tracking-wide text-clay">{L("स्तर 1", "Level 1")}</div>
        <h3 className="text-lg font-bold">{L("आवाज़ दुकान सपोर्ट", "Awaaz Dukaan support")}</h3>
        <p className="mt-1 text-sm text-muted">{L("आम ऑर्डर समस्याओं के लिए: शिकायत, सबूत, कारीगर का जवाब, हमारी जाँच, वापसी या रद्दीकरण में मदद।", "For ordinary order problems: complaint, evidence, the artisan's reply, our review, and help with refunds or cancellation.")}</p>
        <a href="/buyer-protection/new" className={`${link} mt-3 bg-clay text-white`}>{L("शिकायत दर्ज कीजिए", "Raise a complaint")}</a>
      </div>
      <div className={`rounded-2xl border bg-white p-4 ${ring(2)}`}>
        <div className="text-xs font-bold uppercase tracking-wide text-clay">{L("स्तर 2", "Level 2")}</div>
        <h3 className="text-lg font-bold">{OFFICIAL.consumerHelpline.name}</h3>
        <p className="mt-1 text-sm text-muted">{L("जब शिकायत हमारे यहाँ हल न हो, तो उपभोक्ता शिकायत में सहायता के लिए राष्ट्रीय उपभोक्ता हेल्पलाइन से संपर्क कर सकते हैं।", "If a complaint is not resolved here, you can approach the National Consumer Helpline for consumer grievance assistance.")}</p>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted">{L("फ़ोन", "Phone")}</dt><dd><a className="font-bold underline" href={`tel:${OFFICIAL.consumerHelpline.phone}`}>{OFFICIAL.consumerHelpline.phone}</a> · <a className="underline" href="tel:18001114000">{OFFICIAL.consumerHelpline.altPhone}</a></dd>
          <dt className="text-muted">WhatsApp</dt><dd><a className="font-bold underline" href={`https://wa.me/91${OFFICIAL.consumerHelpline.whatsapp}`} target="_blank" rel="noopener noreferrer">{OFFICIAL.consumerHelpline.whatsapp}</a></dd>
          <dt className="text-muted">{L("समय", "Hours")}</dt><dd>{L("सुबह 8 से रात 8 बजे, राष्ट्रीय अवकाश छोड़कर", OFFICIAL.consumerHelpline.hours)}</dd>
        </dl>
        <a href={OFFICIAL.consumerHelpline.url} target="_blank" rel="noopener noreferrer" className={`${link} mt-3 bg-indigo-deep text-white`}>{L("राष्ट्रीय उपभोक्ता हेल्पलाइन खोलिए", "Visit National Consumer Helpline")} ↗</a>
      </div>
      <div className={`rounded-2xl border bg-white p-4 ${ring(3)}`}>
        <div className="text-xs font-bold uppercase tracking-wide text-clay">{L("स्तर 3", "Level 3")}</div>
        <h3 className="text-lg font-bold">{L("पुलिस और साइबर क्राइम सहायता", "Police and cybercrime assistance")}</h3>
        <ul className="mt-2 space-y-2 text-sm">
          <li><b>{OFFICIAL.cybercrime.helplineName}: <a className="underline" href="tel:1930">1930</a></b><br /><span className="text-muted">{L("ऑनलाइन वित्तीय धोखाधड़ी का शक हो तो तुरंत कॉल कीजिए और आधिकारिक साइबर क्राइम पोर्टल पर रिपोर्ट कीजिए।", "If you suspect online financial fraud, call promptly and report on the official cybercrime portal.")}</span></li>
          <li><b>{OFFICIAL.cybercrime.name}</b><br /><a className="break-all underline" href={OFFICIAL.cybercrime.url} target="_blank" rel="noopener noreferrer">cybercrime.gov.in ↗</a></li>
          <li><b>{OFFICIAL.police.name}: <a className="underline" href="tel:112">112</a></b><br /><span className="text-muted">{L("तुरंत ख़तरे या आपातकाल में।", "For immediate danger or emergencies.")}</span></li>
        </ul>
      </div>
      <div className="rounded-2xl bg-sand p-4 text-sm">
        <p className="font-semibold">{L("कौन-सा रास्ता कब?", "Which one, when?")}</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>{L("सामान नहीं पहुँचा या देर हुई: पहले यहाँ शिकायत, फिर ज़रूरत हो तो उपभोक्ता हेल्पलाइन।", "Not delivered or late: first a complaint here, then the Consumer Helpline if needed.")}</li>
          <li>{L("बिना अनुमति पैसे कटे या जानबूझकर ठगी का शक: बैंक को बताइए, 1930 पर कॉल कीजिए, cybercrime.gov.in पर रिपोर्ट कीजिए।", "Money taken without approval, or suspected deliberate cheating: tell your bank, call 1930 and report on cybercrime.gov.in.")}</li>
          <li>{L("हर देरी को धोखाधड़ी नहीं माना जाता।", "A delay on its own is not treated as fraud.")}</li>
        </ul>
        <p className="mt-2 text-xs text-muted">{L("आवाज़ दुकान पुलिस, सरकारी प्राधिकरण या क़ानूनी सेवा नहीं है। कोई घटना अपराध है या नहीं, यह सक्षम प्राधिकरण तय करते हैं।", "Awaaz Dukaan is not a police department, government authority or legal service. Whether something is a criminal offence is determined by the competent authorities.")}</p>
      </div>
    </div>
  );
}
