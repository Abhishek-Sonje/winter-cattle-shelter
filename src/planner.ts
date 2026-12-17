import { z } from "zod";

export const locales = ["hi-IN", "en-IN"] as const;
export type Locale = typeof locales[number];

const observed = z.enum(["yes", "no", "unknown"]);
export const groupSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,32}$/),
  label: z.string().trim().min(1).max(50),
  kind: z.enum(["adult-cattle", "cattle-calves", "adult-buffalo", "buffalo-calves"]),
  count: z.number().int().positive().max(10000).nullable(),
  breed: z.string().trim().max(40).nullable(),
  ageMonths: z.number().int().min(0).max(360).nullable(),
  wetCoat: observed,
  wetBedding: observed,
  draft: observed,
  uncovered: observed,
  clinicalConcern: z.boolean(),
}).strict();

export const profileSchema = z.object({
  groups: z.array(groupSchema).min(1).max(6).refine(
    groups => new Set(groups.map(group => group.id)).size === groups.length,
    "Group IDs must be unique",
  ),
  dryBedding: observed,
  dryPenSlots: z.number().int().min(0).max(10000).nullable(),
}).strict();

export type Profile = z.infer<typeof profileSchema>;
export type Group = z.infer<typeof groupSchema>;
export type WeatherHour = { time: string; temperature: number; wind: number; precipitation: number };
export type Weather =
  | { kind: "live" | "cached" | "simulated"; fetchedAt: string; hours: WeatherHour[] }
  | { kind: "unavailable" };

export const ruleVersion = "exposure-v1";
export const actionText = {
  "vet-advice": { "en-IN": "Seek veterinary advice promptly.", "hi-IN": "जल्द पशु चिकित्सक से सलाह लें।" },
  "vet-draft": { "en-IN": "Review the simulated veterinarian contact request.", "hi-IN": "पशु चिकित्सक से संपर्क का अभ्यास अनुरोध देखें।" },
  "dry-pen": { "en-IN": "Use the dry, ventilated pen with room for this group.", "hi-IN": "इस समूह के लिए जगह वाले सूखे और हवादार बाड़े का उपयोग करें।" },
  "dry-bedding": { "en-IN": "Use the available dry bedding in this pen.", "hi-IN": "इस बाड़े में उपलब्ध सूखा बिछावन लगाएँ।" },
  "check-exposure": { "en-IN": "Check for drafts, wet bedding and wet coats before the night.", "hi-IN": "रात से पहले ठंडी हवा, गीला बिछावन और गीले शरीर की जाँच करें।" },
  "supply-draft": { "en-IN": "Review the simulated request for dry bedding supplies.", "hi-IN": "सूखे बिछावन की सामग्री का अभ्यास अनुरोध देखें।" },
  "routine-check": { "en-IN": "Check this group during your usual shelter round.", "hi-IN": "अपने नियमित दौरे में इस समूह की जाँच करें।" },
} satisfies Record<string, Record<Locale, string>>;
export type ActionCode = keyof typeof actionText;

export type Action = {
  id: string; code: ActionCode; groupId: string; label: string; reasons: string[];
  approvalRequired: boolean; when: "now" | "before-night" | "routine";
};
const rank: Record<ActionCode, number> = {
  "vet-advice": 0, "dry-pen": 1, "dry-bedding": 1, "check-exposure": 2,
  "vet-draft": 3, "supply-draft": 3, "routine-check": 4,
};

export function planNight(profile: Profile, weather: Weather) {
  const hours = weather.kind === "unavailable" ? [] : weather.hours;
  const rainHours = hours.filter(hour => hour.precipitation > 0).map(hour => hour.time);
  const coldest = hours.reduce<WeatherHour | null>(
    (lowest, hour) => !lowest || hour.temperature < lowest.temperature ? hour : lowest, null,
  );
  let slots = profile.dryPenSlots ?? 0;
  const actions: Action[] = [];
  const groups = [...profile.groups].sort(
    (left, right) => Number(isCalf(right)) - Number(isCalf(left)) || left.id.localeCompare(right.id),
  );

  for (const group of groups) {
    const reasons = [
      ...(group.wetCoat === "yes" ? ["wet-coat"] : []),
      ...(group.wetBedding === "yes" ? ["wet-bedding"] : []),
      ...(group.draft === "yes" ? ["reported-draft"] : []),
      ...(rainHours.length && group.uncovered === "yes" ? ["possible-rain-exposure"] : []),
    ];
    const add = (code: ActionCode, evidence: string[]) => {
      actions.push({
        id: `${group.id}:${code}`, code, groupId: group.id, label: group.label, reasons: evidence,
        approvalRequired: code === "vet-draft" || code === "supply-draft",
        when: code === "vet-advice" ? "now" : code === "routine-check" ? "routine" : "before-night",
      });
    };
    if (group.clinicalConcern) {
      add("vet-advice", ["caretaker-reported-concern"]);
      add("vet-draft", ["caretaker-reported-concern"]);
    }
    if (reasons.length) {
      if (group.count !== null && slots >= group.count) {
        add("dry-pen", reasons);
        slots -= group.count;
      } else {
        add("check-exposure", reasons);
        if (group.wetBedding === "yes") {
          if (profile.dryBedding === "yes") add("dry-bedding", reasons);
          if (profile.dryBedding === "no") add("supply-draft", ["dry-bedding-unavailable"]);
        }
      }
    } else {
      const unknown = [group.wetCoat, group.wetBedding, group.draft, group.uncovered].includes("unknown");
      add(unknown ? "check-exposure" : "routine-check", [unknown ? "incomplete-observations" : "routine"]);
    }
  }

  return {
    ruleVersion, weather,
    summary: { coldest, rainHours, reservedDrySlots: (profile.dryPenSlots ?? 0) - slots },
    actions: actions.sort((left, right) => rank[left.code] - rank[right.code]),
  };
}

function isCalf(group: Group) {
  return group.kind.endsWith("calves");
}
