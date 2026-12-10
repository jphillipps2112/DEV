import type { Metadata } from "next";
import "./globals.css";

/** Set to "staging" on the test site (see render.yaml). */
const isTestSite = process.env.APP_ENV === "staging";

export const metadata: Metadata = {
  title: "WorkingMan ERP",
  description: "Spend Less on Software. Invest More in Your People. Quoting, jobs and shipping for manufacturing job shops.",
  // Keep the test site out of search engines.
  ...(isTestSite ? { robots: { index: false, follow: false } } : {}),
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col font-sans">
        {isTestSite && (
          <div role="note" className="bg-orange-600 px-4 py-1 text-center text-sm font-semibold text-white print:hidden">
            TEST SITE — for trying things out. Data here is not real and may be wiped.
          </div>
        )}
        {children}
      </body>
    </html>
  );
}
