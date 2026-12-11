"use client";

import { useActionState, useEffect, useState } from "react";
import { removeImageAction, uploadImageAction } from "@/app/(app)/image-actions";

export type PictureRef = { url: string; thumbUrl: string; width: number; height: number };

const SIZES = { xs: "h-9 w-9", sm: "h-14 w-14", lg: "h-28 w-28" } as const;

/**
 * A record's picture: small, and a click opens it at a viewable size (another click, or Esc,
 * shrinks it back). With `edit`, people allowed to change it can upload or remove it.
 */
export function RecordPicture({
  image, alt, size = "lg", edit, placeholder,
}: {
  image: PictureRef | null;
  alt: string;
  size?: keyof typeof SIZES;
  edit?: { kind: string; recordId: string; path: string };
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open]);

  const box = `${SIZES[size]} shrink-0 overflow-hidden rounded-lg border border-steel-light bg-white`;
  return (
    <div className={size === "lg" ? "flex flex-col items-start gap-2" : "inline-block"} data-testid="record-picture">
      {image ? (
        <button type="button" onClick={() => setOpen(true)} className={`${box} cursor-zoom-in hover:ring-2 hover:ring-safety`} aria-label={`Show larger picture: ${alt}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- private, already-resized picture */}
          <img src={image.thumbUrl} alt={alt} className="h-full w-full object-contain" />
        </button>
      ) : size === "lg" ? (
        <div className={`${box} flex items-center justify-center border-dashed text-center text-xs text-steel`}>{placeholder ?? "No picture"}</div>
      ) : null}
      {open && image && (
        <div
          role="dialog"
          aria-label={alt}
          className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-charcoal/80 p-4"
          onClick={() => setOpen(false)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- private, already-resized picture */}
          <img
            src={image.url}
            alt={alt}
            width={image.width}
            height={image.height}
            className="max-h-[85vh] max-w-[90vw] rounded-lg border-4 border-safety bg-white object-contain shadow-2xl"
            style={{ width: "auto", height: "auto" }}
            data-testid="picture-large"
          />
        </div>
      )}
      {edit && size === "lg" && <PictureEditor edit={edit} hasImage={!!image} />}
    </div>
  );
}

function PictureEditor({ edit, hasImage }: { edit: { kind: string; recordId: string; path: string }; hasImage: boolean }) {
  const [upState, upload, uploading] = useActionState(uploadImageAction.bind(null, edit.kind, edit.recordId, edit.path), undefined);
  const [rmState, remove, removing] = useActionState(removeImageAction.bind(null, edit.kind, edit.recordId, edit.path), undefined);
  const error = upState?.error ?? rmState?.error;
  return (
    <div className="space-y-1 text-xs">
      <form action={upload} key={upState?.ok ?? "up"} className="flex flex-col gap-1">
        <label className="cursor-pointer text-charcoal underline decoration-steel/50 underline-offset-2">
          {hasImage ? "Change picture" : "Add picture"}
          <input
            type="file"
            name="picture"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={(e) => e.currentTarget.form?.requestSubmit()}
          />
        </label>
        {uploading && <span className="text-steel">Uploading…</span>}
      </form>
      {hasImage && (
        <form action={remove}>
          <button disabled={removing} className="text-red-700 hover:underline disabled:opacity-60">Remove picture</button>
        </form>
      )}
      {error && <p role="alert" className="max-w-40 text-red-700">{error}</p>}
    </div>
  );
}
