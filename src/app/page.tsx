import Link from "next/link";

export default function Home() {
  return (
    <main className="flex flex-1 items-center justify-center p-8">
      <div className="max-w-lg text-center space-y-6">
        <h1 className="text-4xl font-bold tracking-tight">Job Shop ERP</h1>
        <p className="text-lg text-slate-600">
          Quote it, make it, ship it — one system for your whole shop.
        </p>
        <div className="flex justify-center gap-3">
          <Link href="/signup" className="rounded-md bg-blue-700 px-5 py-2.5 font-medium text-white hover:bg-blue-800">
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
