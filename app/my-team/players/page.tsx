"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/lib/supabase";
import { loadLedTeam } from "@/lib/team-leadership";
import { withOptionalColumn } from "@/lib/optional-column";
import { playsPosition, positionLabel } from "@/lib/profile-options";
import { backLinkClick } from "@/lib/back-navigation";

type Player = {
  id: string;
  full_name: string;
  /** Primary position; `positions` is everything they play. */
  position: string;
  positions?: string[] | null;
  experience: string;
  location: string;
};

const positions = ["All", "GK", "CB", "LB", "RB", "CDM", "CM", "CAM", "RW", "LW", "ST"];

function StatBar({ value }: { value: number }) {
  return (
    <div className="w-full h-1 bg-background rounded-full">
      <div className="h-1 bg-accent rounded-full" style={{ width: `${value}%` }} />
    </div>
  );
}

function PlayerModal({ player, onClose }: { player: Player; onClose: () => void }) {
  const initials = player.full_name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();

  return (
    <div className="fixed inset-0 z-50 bg-scrim flex items-end" onClick={onClose}>
      <div className="w-full bg-surface rounded-t-2xl p-5 max-h-[85dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="w-10 h-1 bg-border rounded-full mx-auto mb-5" />

        <div className="flex items-center gap-4 mb-5">
          <div className="w-14 h-14 rounded-full bg-accent/10 border border-accent/30 flex items-center justify-center flex-shrink-0">
            <span className="text-lg font-bold text-accent-ink">{initials}</span>
          </div>
          <div>
            <p className="font-bold text-lg">{player.full_name}</p>
            <p className="text-sm text-text-secondary">{[positionLabel(player), player.experience].filter(Boolean).join(" · ")}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 mb-5">
          {[
            { label: "Games Played", value: "—" },
            { label: "Goals", value: "—" },
            { label: "Assists", value: "—" },
            { label: "Win Rate", value: "—" },
          ].map((s) => (
            <div key={s.label} className="bg-surface border border-border rounded-btn p-3">
              <p className="text-lg font-bold text-accent-ink">{s.value}</p>
              <p className="text-xs text-text-secondary">{s.label}</p>
            </div>
          ))}
        </div>

        <div className="bg-surface border border-border rounded-btn p-4 mb-4 space-y-3">
          <p className="text-xs font-semibold text-text-secondary uppercase tracking-wider mb-2">Profile</p>
          <div className="flex justify-between text-xs">
            <span className="text-text-secondary">Location</span>
            <span className="font-semibold">{player.location || "—"}</span>
          </div>
          <div className="flex justify-between text-xs">
            <span className="text-text-secondary">Experience</span>
            <span className="font-semibold">{player.experience || "—"}</span>
          </div>
          <div className="flex justify-between text-xs">
            <span className="text-text-secondary">Position</span>
            <span className="font-semibold">{positionLabel(player) || "—"}</span>
          </div>
        </div>

        <div className="bg-surface border border-border rounded-btn p-4 mb-4 space-y-3">
          <p className="text-xs font-semibold text-text-secondary uppercase tracking-wider mb-2">Performance</p>
          <p className="text-xs text-text-secondary italic">Stats will populate after matches are played.</p>
          {[
            { label: "Attacking", value: 0 },
            { label: "Defending", value: 0 },
            { label: "Consistency", value: 0 },
          ].map((b) => (
            <div key={b.label}>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-text-secondary">{b.label}</span>
                <span className="font-semibold text-text-secondary">—</span>
              </div>
              <StatBar value={b.value} />
            </div>
          ))}
        </div>

        <button onClick={onClose} className="w-full py-3 rounded-xl border border-border text-sm font-semibold text-text-secondary">
          Close
        </button>
      </div>
    </div>
  );
}

export default function PlayersPage() {
  const { user } = useAuth();
  const [players, setPlayers] = useState<Player[]>([]);
  const [teamName, setTeamName] = useState("");
  const [loading, setLoading] = useState(true);
  const [posFilter, setPosFilter] = useState("All");
  const [selected, setSelected] = useState<Player | null>(null);

  useEffect(() => {
    if (!user) return;

    // The team this user runs — captain or co-captain
    loadLedTeam<{ id: string; name: string; captain_id: string }>(user.id, "id, name, captain_id")
      .then(async (team) => {
        if (!team) { setLoading(false); return; }
        setTeamName(team.name);

        // The captain has no team_members row, so their profile is fetched
        // separately and put at the head of the list. That's the team's
        // captain, not the viewer — a co-captain is in the members query.
        const captainId = team.captain_id ?? user!.id;
        // Both queries want `positions`, and both fail together if the
        // multi-select migration hasn't been run — so they are guarded as one.
        const { data: squad } = await withOptionalColumn<{ captain: Player | null; members: unknown[] }>(
          "positions",
          async (include) => {
            const cols = include
              ? "id, full_name, position, positions, experience, location"
              : "id, full_name, position, experience, location";
            const [cap, mem] = await Promise.all([
              supabase.from("profiles").select(cols).eq("id", captainId).maybeSingle(),
              supabase.from("team_members").select(`profiles(${cols})`)
                .eq("team_id", team.id).eq("status", "approved"),
            ]);
            return {
              data: { captain: (cap.data as unknown as Player) ?? null, members: mem.data ?? [] },
              error: cap.error ?? mem.error,
            };
          },
        );
        const captainProfile = squad?.captain ?? null;
        const members = squad?.members ?? [];

        const memberProfiles = (members ?? []).map((row: any) => row.profiles).filter(Boolean) as Player[];
        const allProfiles = [
          ...(captainProfile ? [captainProfile] : []),
          ...memberProfiles.filter((p) => p.id !== captainId),
        ];

        setPlayers(allProfiles);
        setLoading(false);
      });
  }, [user]);

  // Any position the player covers, not only their primary one.
  const filtered = posFilter === "All" ? players : players.filter((p) => playsPosition(p, posFilter));

  return (
    <div className="flex flex-col min-h-screen px-4 pt-16 pb-8">
      <div className="flex items-center gap-3 mb-6">
        <a onClick={backLinkClick} href="/my-team?tab=members">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#5A6478" strokeWidth="2" strokeLinecap="round"><path d="M19 12H5M12 5l-7 7 7 7"/></svg>
        </a>
        <div>
          <h1 className="text-xl font-extrabold">Players</h1>
          <p className="text-xs text-text-secondary">{teamName || "Your team"} · {players.length} players</p>
        </div>
      </div>

      <a href="/my-team/transfer" className="flex items-center justify-between bg-surface border border-border rounded-btn px-4 py-3 mb-4">
        <div className="flex items-center gap-3">
          <span className="text-xl">🔄</span>
          <div>
            <p className="text-sm font-semibold">Transfer Window</p>
            <p className="text-xs text-text-secondary">Scout &amp; sign new players</p>
          </div>
        </div>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5A6478" strokeWidth="2" strokeLinecap="round"><path d="M9 18l6-6-6-6"/></svg>
      </a>

      <div className="flex gap-2 overflow-x-auto pb-2 mb-4">
        {positions.map((pos) => (
          <button
            key={pos}
            onClick={() => setPosFilter(pos)}
            className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${posFilter === pos ? "bg-accent text-white border-accent" : "bg-surface-2 text-text-secondary border-border"}`}
          >
            {pos}
          </button>
        ))}
      </div>

      {loading && (
        <div className="py-12 text-center text-sm text-text-secondary">Loading players…</div>
      )}

      {!loading && players.length === 0 && (
        <div className="py-12 text-center">
          <p className="text-sm text-text-secondary">No approved players yet.</p>
          <p className="text-xs text-text-secondary mt-1">Approve join requests from the My Team page.</p>
        </div>
      )}

      <div className="space-y-2">
        {filtered.map((player) => {
          const initials = player.full_name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
          return (
            <button
              key={player.id}
              onClick={() => setSelected(player)}
              className="w-full bg-surface border border-border rounded-btn px-4 py-3 flex items-center gap-3 text-left"
            >
              <div className="w-10 h-10 rounded-full bg-accent/10 border border-accent/30 flex items-center justify-center flex-shrink-0">
                <span className="text-xs font-bold text-accent-ink">{initials}</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate">{player.full_name}</p>
                <p className="text-xs text-text-secondary">{[positionLabel(player), player.experience].filter(Boolean).join(" · ")}</p>
              </div>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5A6478" strokeWidth="2" strokeLinecap="round"><path d="M9 18l6-6-6-6"/></svg>
            </button>
          );
        })}
      </div>

      {selected && <PlayerModal player={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
