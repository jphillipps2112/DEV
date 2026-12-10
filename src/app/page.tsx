import Link from "next/link";
import { TAGLINE, Wordmark } from "@/components/brand";

export default function Home() {
  return (
    <main className="flex flex-1 items-center justify-center p-8">
      <div className="max-w-lg text-center space-y-6">
        <h1><Wordmark size="lg" /></h1>
        <p className="text-2xl font-semibold">{TAGLINE}</p>
        <p className="text-lg text-steel">
          Quote it, make it, ship it — one system for your whole shop.
        </p>
        <div className="mx-auto h-1.5 w-24 rounded bg-safety" aria-hidden />
        <div className="flex justify-center gap-3">
          <Link href="/signup" className="rounded-md bg-safety px-5 py-2.5 font-medium text-charcoal hover:bg-safety-dark">
            Start your company
          </Link>
          <Link href="/login" className="rounded-md border border-slate-300 bg-white px-5 py-2.5 font-medium hover:bg-slate-100">
            Log in
          </Link>
        </div>
      </div>
    </main>
  );
}
