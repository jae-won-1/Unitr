import { NextRequest, NextResponse } from "next/server";
import { isPreviewTester, PREVIEW_SERVER, verifiedUser } from "@/lib/api-auth";
import { STRIPE_TEST_KEY } from "@/lib/preview-mode";

export const dynamic = "force-dynamic";
// A GET-only route: force-dynamic alone leaves its fetches in Next's data
// cache (lib/no-store-fetch.ts), so say so outright.
export const fetchCache = "force-no-store";

// Asked by the phone before it switches into preview mode, OF the preview
// server: is this a preview server, and may this person use it? Every other
// route on a preview server simply treats a non-tester as signed out
// (lib/api-auth.ts), which would look like a broken app rather than a no.
export async function GET(req: NextRequest) {
  const user = await verifiedUser(req);
  return NextResponse.json({
    preview: PREVIEW_SERVER && STRIPE_TEST_KEY,
    allowed: Boolean(user) && (!PREVIEW_SERVER || isPreviewTester(user!.email)),
  });
}
