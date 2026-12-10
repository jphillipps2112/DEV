import { getCurrentAuth } from "@/server/auth/current";
import { getCompanyLogo } from "@/server/services/company";

// The signed-in company's logo, for printed forms. Never another company's.
export async function GET() {
  const auth = await getCurrentAuth();
  if (!auth) return new Response("Not signed in", { status: 401 });
  const logo = await getCompanyLogo(auth);
  if (!logo) return new Response("No logo", { status: 404 });
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      "Content-Type": logo.type,
      // Private to this browser; the address changes (?v=…) whenever the logo does.
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
