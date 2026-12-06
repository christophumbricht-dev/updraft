// How full QNH Core is, against the free plan (supabase.com/pricing, 6.12.2026). The whole project counts:
// cockpit and other apps share it. Yellow from 70 %, red from 85 % (Christoph 6.12.2026).
// Egress and function calls are not readable from SQL: those only in the Supabase dashboard (Usage).
export const FREE_PLAN = { db_bytes: 500 * 1024 ** 2, storage_bytes: 1024 ** 3, users: 50_000 };
export const YELLOW = 70, RED = 85;

export type Level = "ok" | "gelb" | "rot";
export type Meter = { key: keyof typeof FREE_PLAN; label: string; used: number; limit: number; pct: number; level: Level };

const LABEL: Record<keyof typeof FREE_PLAN, string> = { db_bytes: "Datenbank", storage_bytes: "Speicher (Dateien)", users: "Konten" };

export function meters(raw: Partial<Record<keyof typeof FREE_PLAN, number>>): { meters: Meter[]; level: Level } {
  const list = (Object.keys(FREE_PLAN) as (keyof typeof FREE_PLAN)[]).map((key) => {
    const used = Number(raw[key] ?? 0), limit = FREE_PLAN[key];
    const pct = Math.round((used / limit) * 1000) / 10;
    const level: Level = pct >= RED ? "rot" : pct >= YELLOW ? "gelb" : "ok";
    return { key, label: LABEL[key], used, limit, pct, level };
  });
  const level: Level = list.some((m) => m.level === "rot") ? "rot" : list.some((m) => m.level === "gelb") ? "gelb" : "ok";
  return { meters: list, level };
}
