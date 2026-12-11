import Link from "next/link";

/** On existing quotes, orders and jobs: the part they were made with is no longer the active revision. */
export function NewerRevisionNote({ newer, link = true }: { newer?: { id: string; label: string }; link?: boolean }) {
  if (!newer) return null;
  return (
    <p className="text-sm text-amber-900" data-testid="newer-revision">
      ⚠ {link ? <Link href={`/parts/${newer.id}`} className="underline">{newer.label}</Link> : newer.label} is now the active revision.
      This keeps the revision it was made with.
    </p>
  );
}
