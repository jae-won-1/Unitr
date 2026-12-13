"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/contexts/AuthContext";
import { TEAM_FORMATS, TEAM_LEVELS } from "@/lib/team-options";
import { categoryForGender, type GenderCategory } from "@/lib/gender";
import { GenderCategoryPicker } from "@/components/GenderControls";
import { LINKED_FINANCE } from "@/lib/finance-mode";
import { backLinkClick } from "@/lib/back-navigation";

// Shared with Team Settings (lib/team-options.ts), which edits these same
// answers afterwards — a team that later plays 5s as well as 11s says so
// there, where players per side is a multi-select.
const levels = TEAM_LEVELS;
const formats = TEAM_FORMATS;

export default function CreateTeamPage() {
  const router = useRouter();
  const { user } = useAuth();

  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [level, setLevel] = useState("");
  const [format, setFormat] = useState("");
  const [description, setDescription] = useState("");
  const [joiningFee, setJoiningFee] = useState("");
  // Men's or women's: which events the team can enter and which games it can
  // post. Starts on the captain's own answer; someone who preferred not to say
  // picks.
  const [genderCategory, setGenderCategory] = useState<GenderCategory | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    supabase.from("profiles").select("gender").eq("id", user.id).maybeSingle()
      .then(({ data }) => setGenderCategory((prev) => prev ?? categoryForGender(data?.gender)));
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name || !location || !level || !format || !genderCategory) {
      setError("Please fill in all required fields.");
      return;
    }
    if (!user) {
      setError("You must be signed in to create a team.");
      return;
    }

    const joiningFeePence = joiningFee ? Math.round(parseFloat(joiningFee) * 100) : 0;
    if (!Number.isFinite(joiningFeePence) || joiningFeePence < 0) {
      setError("Joining fee must be a positive amount (or left empty for none).");
      return;
    }

    setLoading(true);

    // Missing-migration guard (house convention): a column whose migration
    // hasn't been run is dropped and the team registered without it, rather
    // than failing. Without gender_category the database simply has no men's
    // and women's yet.
    const row: Record<string, unknown> = {
      name,
      location,
      level,
      format,
      description,
      captain_id: user.id,
      joining_fee_pence: joiningFeePence,
      gender_category: genderCategory,
    };
    let { error: insertError } = await supabase.from("teams").insert(row);
    for (const optional of ["gender_category", "joining_fee_pence"]) {
      if (insertError && insertError.message.includes(optional)) {
        delete row[optional];
        ({ error: insertError } = await supabase.from("teams").insert(row));
      }
    }

    if (insertError) {
      setError(insertError.message);
      setLoading(false);
      return;
    }

    setLoading(false);
    window.location.href = "/my-team";
  };

  return (
    <div className="flex flex-col min-h-screen px-4 pt-16 pb-8">
      <header className="flex items-center gap-3 mb-8">
        <a onClick={backLinkClick} href="/my-team" className="w-9 h-9 rounded-full bg-surface-2 border border-border flex items-center justify-center">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5A6478" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M19 12H5M12 5l-7 7 7 7" />
          </svg>
        </a>
        <div>
          <h1 className="text-xl font-extrabold">Register Your Team</h1>
          <p className="text-xs text-text-secondary mt-0.5">Set up your team profile on Uniter</p>
        </div>
      </header>

      <form onSubmit={handleSubmit} className="flex flex-col gap-5">

        {error && (
          <div className="bg-red-500/10 border border-red-500/30 rounded-xl px-4 py-3">
            <p className="text-sm text-red-600">{error}</p>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-text-secondary">Team Name <span className="text-red-600">*</span></label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Hackney United"
            className="bg-surface border border-border rounded-btn px-4 py-3 text-sm text-text-primary placeholder:text-text-secondary outline-none focus:border-accent/60"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-text-secondary">Location <span className="text-red-600">*</span></label>
          <input
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g. Hackney, London"
            className="bg-surface border border-border rounded-btn px-4 py-3 text-sm text-text-primary placeholder:text-text-secondary outline-none focus:border-accent/60"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-text-secondary">Men&rsquo;s or women&rsquo;s team <span className="text-red-600">*</span></label>
          <GenderCategoryPicker value={genderCategory} onChange={setGenderCategory} />
          <p className="text-xs text-text-secondary">
            Your team plays and enters events in this category.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-text-secondary">Level <span className="text-red-600">*</span></label>
          <div className="flex gap-2 flex-wrap">
            {levels.map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setLevel(l)}
                className={`px-4 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                  level === l ? "bg-accent text-white border-accent" : "bg-surface-2 border-border text-text-secondary"
                }`}
              >
                {l}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          {/* The column stays `format` — it is read across the Transfer Market,
              TeamsPanel and the match composers. This is a label change only. */}
          <label className="text-sm font-medium text-text-secondary">Preferred players per side <span className="text-red-600">*</span></label>
          <div className="flex gap-2 flex-wrap">
            {formats.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFormat(f)}
                className={`px-4 py-2.5 rounded-xl border text-sm font-medium transition-colors ${
                  format === f ? "bg-accent text-white border-accent" : "bg-surface-2 border-border text-text-secondary"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        {/* Linked finance sets the joining fee on the Team Finance screen once
            the team exists, as a payment request — not here. */}
        {!LINKED_FINANCE && (
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-text-secondary">Joining fee <span className="text-text-secondary font-normal">(optional)</span></label>
          <div className="relative">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-text-secondary">£</span>
            <input
              type="number"
              min={0}
              step={1}
              inputMode="decimal"
              value={joiningFee}
              onChange={(e) => setJoiningFee(e.target.value)}
              placeholder="0 — no joining fee"
              className="w-full bg-surface border border-border rounded-btn pl-8 pr-4 py-3 text-sm text-text-primary placeholder:text-text-secondary outline-none focus:border-accent/60"
            />
          </div>
          <p className="text-xs text-text-secondary">
            Every player pays this once, into your team&rsquo;s credit balance — the pot that
            covers pitch bookings and tournament entry fees. You can change it later in Team
            Settings, and the whole squad moves onto the new amount.
          </p>
        </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-text-secondary">Description <span className="text-text-secondary font-normal">(optional)</span></label>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Tell players what your team is about..."
            className="bg-surface border border-border rounded-btn px-4 py-3 text-sm text-text-primary placeholder:text-text-secondary outline-none focus:border-accent/60 resize-none"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-3.5 rounded-btn bg-accent text-white font-bold text-sm mt-2 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {loading ? (
            <>
              <svg className="animate-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
              Creating team…
            </>
          ) : "Register Team"}
        </button>
      </form>
    </div>
  );
}
