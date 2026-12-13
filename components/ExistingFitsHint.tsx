"use client";

import Link from "next/link";
import {
  eventWhenWhere,
  postWhenWhere,
  useOpenMatchPosts,
  useOpenTournaments,
  useTeamAvailability,
} from "@/lib/game-feed";
import { bestFit, compareFits, fitDetail, NOTIFY_TIERS, type AvailabilityFit } from "@/lib/availability-match";
import { fmtKickoff } from "@/lib/match-dates";
import { useViewerGender } from "@/lib/viewer-gender";

// "Before you post: these already exist." Shown on Post a Match when games
// close to the team's availability poll are already on the feed — joining one
// is quicker than posting and waiting for an opponent. Only the strong fits
// (exact / close, the same tiers the bell notifies about), only games the
// team could take, and nothing at all when there are none: the page is for
// posting, and an empty box here would just be in the way.
export default function ExistingFitsHint({ teamId, userId }: { teamId: string; userId: string }) {
  const { availability } = useTeamAvailability(teamId);
  const { posts } = useOpenMatchPosts(teamId);
  const { tournaments } = useOpenTournaments(teamId);
  const { viewer } = useViewerGender(userId);
  const category = viewer.teamCategory;

  if (!availability) return null;

  type Row = { key: string; name: string; when: string; fit: AvailabilityFit };
  const rows: Row[] = [];
  for (const p of posts) {
    if (category && p.genderCategory !== category) continue;
    const fit = bestFit(availability, postWhenWhere(p));
    if (fit && NOTIFY_TIERS.includes(fit.tier)) rows.push({ key: `p${p.id}`, name: p.team, when: p.date, fit });
  }
  for (const t of tournaments) {
    if (category && t.genderCategory !== category) continue;
    if (t.joinedTeamIds.includes(teamId) || t.joinedCount >= t.maxTeams) continue;
    const fit = bestFit(availability, eventWhenWhere(t));
    if (fit && NOTIFY_TIERS.includes(fit.tier)) rows.push({ key: `t${t.id}`, name: t.title, when: fmtKickoff(t.matchDate, t.startTime), fit });
  }
  if (rows.length === 0) return null;
  rows.sort((a, b) => compareFits(a.fit, b.fit));

  return (
    <div className="bg-accent/5 border border-accent/20 rounded-2xl p-4">
      <p className="text-sm font-semibold mb-1">
        {rows.length} game{rows.length === 1 ? "" : "s"} already fit{rows.length === 1 ? "s" : ""} your availability
      </p>
      <p className="text-xs text-text-secondary leading-relaxed mb-3">
        Joining one is quicker than posting your own and waiting for an opponent.
      </p>
      <ul className="space-y-2 mb-3">
        {rows.slice(0, 3).map((r) => (
          <li key={r.key} className="bg-surface border border-border rounded-xl px-3 py-2">
            <p className="text-sm font-bold truncate">{r.name}</p>
            <p className="text-xs text-text-secondary truncate">{r.when}</p>
            <p className="text-[11px] font-semibold text-accent-ink truncate">{fitDetail(r.fit)}</p>
          </li>
        ))}
      </ul>
      <Link href="/" className="block w-full py-2 rounded-xl bg-accent text-white text-center text-xs font-bold">
        {rows.length > 3 ? `See all ${rows.length} on Home` : "See them on Home"}
      </Link>
    </div>
  );
}
