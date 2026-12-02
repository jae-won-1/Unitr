import { STRIPE_TEST_MODE } from "@/lib/stripe-mode";

// A strip across the top of every page while the site runs on Stripe's test
// keys — the preview site (CLAUDE.md, Preview mode) or local development. The
// data is the live database's, so it has to be obvious that the payments are
// not. Renders nothing on the live site: the key is inlined at build time.
export default function PreviewBanner() {
  if (!STRIPE_TEST_MODE) return null;
  // A pill just under the TopBar (fixed, h-14), above the page and below the
  // sheets; it never takes a tap.
  return (
    <div className="fixed top-14 inset-x-0 z-[45] pointer-events-none flex justify-center px-4 pt-1">
      <span className="bg-[#B45309] text-white text-[10px] font-semibold rounded-full px-3 py-0.5 shadow">
        Preview mode · test payments only · card 4242 4242 4242 4242
      </span>
    </div>
  );
}
