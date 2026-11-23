import type { LineRef } from "../prefs/schema.ts";
import { modeKeyOf } from "./normalize.ts";

export interface OtpRoute {
  gtfsId: string;
  shortName: string | null;
  longName: string | null;
  mode: string | null;
  color: string | null;
  textColor: string | null;
}

export interface LineOption extends LineRef {
  longName: string | null;
  color: string | null;
  textColor: string | null;
}

/** Natural sort so "2" < "10" < "152" < "A". */
const collator = new Intl.Collator("es-AR", { numeric: true, sensitivity: "base" });

export function toLineOptions(routes: OtpRoute[]): LineOption[] {
  return routes
    .flatMap((r) => {
      const mode = modeKeyOf(r.mode);
      if (!mode) return [];
      return [
        {
          id: r.gtfsId,
          label: r.shortName ?? r.longName ?? r.gtfsId,
          mode,
          longName: r.longName,
          color: r.color ? `#${r.color}` : null,
          textColor: r.textColor ? `#${r.textColor}` : null,
        },
      ];
    })
    .sort((a, b) => a.mode.localeCompare(b.mode) || collator.compare(a.label, b.label));
}
