"use client";

export function PrintButton() {
  return (
    <button
      onClick={() => window.print()}
      className="rounded-md bg-safety px-4 py-2 text-sm font-medium text-charcoal hover:bg-safety-dark print:hidden"
    >
      Print or save as PDF
    </button>
  );
}
