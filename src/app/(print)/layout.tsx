import { Suspense } from "react";

// Pages meant for printing: no app menu. Each page checks the session itself.
export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-4xl bg-white p-8 print:p-0">
      <Suspense fallback={<p>Loading…</p>}>{children}</Suspense>
    </main>
  );
}
