export function calculatePriceCents(distanceMeters: number, durationSeconds: number, category: string) {
  const km = distanceMeters / 1000;
  const min = durationSeconds / 60;
  const base = 500; // R$5,00
  const perKm = category === "confort" ? 320 : category === "moto" ? 160 : 240;
  const perMin = 40;
  const raw = base + km * perKm + min * perMin;
  const minFare = category === "moto" ? 700 : 900;
  return Math.max(minFare, Math.round(raw));
}

const allowed: Record<string, string[]> = {
  requested: ["searching_driver", "cancelled"],
  searching_driver: ["driver_found", "cancelled"],
  driver_found: ["driver_en_route", "cancelled"],
  driver_en_route: ["in_progress", "cancelled"],
  in_progress: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export function canTransition(from: string, to: string) {
  return (allowed[from] || []).includes(to);
}
