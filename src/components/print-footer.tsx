import { WEBSITE, WEBSITE_URL } from "./brand";
import type { Letterhead } from "@/server/services/company";

export const workingManFooterText = (companyName: string) => `${companyName} is a WorkingMan Shop. ${WEBSITE}`;

/** The "is a WorkingMan Shop" line at the bottom of printed forms, if the shop has it switched on. */
export function PrintFooter({ letterhead }: { letterhead: Letterhead }) {
  if (!letterhead.showWorkingManFooter) return null;
  return (
    <footer className="mt-10 border-t-2 border-safety pt-2 text-center text-xs text-steel" data-testid="workingman-footer">
      {letterhead.name} is a WorkingMan Shop.{" "}
      <a href={WEBSITE_URL} className="font-semibold text-charcoal">{WEBSITE}</a>
    </footer>
  );
}

/** Logo, name, address and contact line at the top of customer-facing forms. */
export function Letterhead({ letterhead }: { letterhead: Letterhead }) {
  return (
    <div className="flex items-start gap-3" data-testid="letterhead">
      {letterhead.logoUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- served from our own route, sized by CSS
        <img src={letterhead.logoUrl} alt="" className="max-h-16 max-w-40 object-contain" />
      )}
      <div className="leading-snug">
        <p className="text-lg font-semibold">{letterhead.name}</p>
        {letterhead.addressLines.map((l) => <p key={l}>{l}</p>)}
        {letterhead.contactLine && <p className="text-slate-600">{letterhead.contactLine}</p>}
      </div>
    </div>
  );
}
