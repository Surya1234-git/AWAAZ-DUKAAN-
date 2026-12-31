// A sample of well-known ODOP crafts so the form can suggest a craft once a district is typed.
// This is a convenience list, not an authoritative registry; "Other" accepts any craft.
export const CRAFT_SUGGESTIONS: { district: string; district_hi: string; craft: string; craft_hi: string }[] = [
  { district: "Lucknow", district_hi: "लखनऊ", craft: "Chikankari embroidery", craft_hi: "चिकनकारी" },
  { district: "Varanasi", district_hi: "वाराणसी", craft: "Banarasi silk", craft_hi: "बनारसी सिल्क" },
  { district: "Moradabad", district_hi: "मुरादाबाद", craft: "Brassware", craft_hi: "पीतल के बर्तन व शिल्प" },
  { district: "Firozabad", district_hi: "फ़िरोज़ाबाद", craft: "Glassware", craft_hi: "काँच के उत्पाद" },
  { district: "Khurja", district_hi: "खुर्जा", craft: "Pottery", craft_hi: "खुर्जा पॉटरी" },
  { district: "Bhadohi", district_hi: "भदोही", craft: "Hand-knotted carpet", craft_hi: "भदोही कालीन" },
  { district: "Kannauj", district_hi: "कन्नौज", craft: "Attar (perfume)", craft_hi: "कन्नौज का इत्र" },
  { district: "Saharanpur", district_hi: "सहारनपुर", craft: "Wood carving", craft_hi: "लकड़ी की नक्काशी" },
  { district: "Aligarh", district_hi: "अलीगढ़", craft: "Locks and hardware", craft_hi: "ताले व हार्डवेयर" },
  { district: "Agra", district_hi: "आगरा", craft: "Leather footwear", craft_hi: "चमड़े के जूते" },
  { district: "Azamgarh", district_hi: "आज़मगढ़", craft: "Black pottery", craft_hi: "ब्लैक पॉटरी (निजामाबाद)" },
  { district: "Gorakhpur", district_hi: "गोरखपुर", craft: "Terracotta", craft_hi: "टेराकोटा" },
];

export function suggestCraft(district: string): { craft: string; craft_hi: string } | null {
  const d = district.trim().toLowerCase();
  if (!d) return null;
  return CRAFT_SUGGESTIONS.find((c) => c.district.toLowerCase() === d) ?? null;
}
