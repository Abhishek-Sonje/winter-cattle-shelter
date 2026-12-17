import type { Profile, WeatherHour } from "./planner.ts";

export const mathura = { latitude: 27.49, longitude: 77.67 };
export const sampleProfile: Profile = {
  groups: [
    { id: "calves", label: "Sahiwal calves", kind: "cattle-calves", count: 2, breed: "Sahiwal",
      ageMonths: 9, wetCoat: "no", wetBedding: "yes", draft: "yes", uncovered: "no", clinicalConcern: false },
    { id: "cows", label: "Adult cattle", kind: "adult-cattle", count: 8, breed: null,
      ageMonths: null, wetCoat: "no", wetBedding: "no", draft: "no", uncovered: "no", clinicalConcern: false },
  ],
  dryBedding: "no", dryPenSlots: 2,
};

export function sampleHours(start: string): WeatherHour[] {
  return Array.from({ length: 12 }, (_, index) => ({
    time: new Date(Date.parse(start) + index * 3600000).toISOString(),
    temperature: index < 10 ? 12 - index / 2 : 8,
    wind: 14 + index,
    precipitation: index === 3 ? 1 : 0,
  }));
}
