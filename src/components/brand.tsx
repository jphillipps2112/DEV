/** Product name and tagline, in one place. */
export const PRODUCT_NAME = "WorkingMan ERP";
export const TAGLINE = "Spend Less on Software. Invest More in Your People.";
export const WEBSITE = "www.workingmanerp.com";
export const WEBSITE_URL = "https://www.workingmanerp.com";

/** The WorkingMan ERP wordmark: a Safety Yellow badge with a W, then the name. */
export function Wordmark({ tone = "light", size = "md" }: { tone?: "light" | "dark"; size?: "md" | "lg" }) {
  const badge = size === "lg" ? "h-10 w-10 text-2xl" : "h-7 w-7 text-base";
  const text = size === "lg" ? "text-3xl" : "text-lg";
  return (
    <span className="inline-flex items-center gap-2" aria-label={PRODUCT_NAME}>
      <span aria-hidden className={`${badge} inline-flex items-center justify-center rounded-md bg-safety font-black text-charcoal`}>
        W
      </span>
      <span aria-hidden className={`${text} font-extrabold tracking-tight ${tone === "dark" ? "text-offwhite" : "text-charcoal"}`}>
        WorkingMan <span className={tone === "dark" ? "text-safety" : "text-steel"}>ERP</span>
      </span>
    </span>
  );
}
