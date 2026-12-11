import { getCurrentAuth } from "@/server/auth/current";
import { getRecordImage, IMAGE_KINDS } from "@/server/services/images";

// A record's picture, only ever from the signed-in company.
export async function GET(req: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const auth = await getCurrentAuth();
  if (!auth) return new Response("Not signed in", { status: 401 });
  const { kind, id } = await params;
  const k = IMAGE_KINDS[kind];
  if (!k) return new Response("Not found", { status: 404 });
  const size = new URL(req.url).searchParams.get("size") === "full" ? "full" : "thumb";
  const bytes = await getRecordImage(auth, k, id, size);
  if (!bytes) return new Response("No picture", { status: 404 });
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/webp",
      // Private to this browser; the address changes (?v=…) whenever the picture does.
      "Cache-Control": "private, max-age=604800, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
