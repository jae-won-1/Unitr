"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { recordPage } from "@/lib/back-navigation";

// Keeps lib/back-navigation.ts's record of which screens this tab has shown,
// so a back arrow knows whether "back" is still inside the app. Renders nothing.
export default function BackNavigationTracker() {
  const pathname = usePathname();
  useEffect(() => { if (pathname) recordPage(pathname); }, [pathname]);
  return null;
}
