'use client';

import { useState, useEffect } from 'react';
import { saveOnboarding } from "@/app/actions";
import Image from "next/image";
import Link from "next/link";
import { useAuthGuard } from "@/hooks/useAuthGuard";
import { api } from "@/lib/api";
import { VOICE_LANGUAGES } from '@/lib/languages';
import { GazetteSelect } from "@/components/common/GazetteSelect";
import { AlertCircle, ArrowRight, X } from "lucide-react";

// One short page. Only what we need to find the right news: who you are, your goal, when, and which topics.
const ROLES = ["Student", "Working Professional", "Job Seeker", "Career Changer", "Entrepreneur / Founder", "Freelancer", "Researcher", "Other"];
const TIMELINES = ["Next few months", "6–12 months", "1-3 years", "3+ years", "I'm still figuring it out"];
const CATEGORIES = [
  "Career & Jobs", "Skills & Learning", "Technology & AI",
  "Industry Trends", "Companies & Opportunities", "Education",
  "Research & Innovation", "Business & Startups", "Money & Economy",
  "Government & Policy", "Local / Regional Developments",
];

const INPUT = "gazette-input text-[12.5px]";

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`px-3.5 py-1.5 rounded-full text-[11.5px] font-medium transition-all cursor-pointer font-dm-sans border shadow-2xs ${
        active
          ? 'bg-[#701A23] border-[#701A23] text-white font-semibold'
          : 'bg-white border-[#E4D9CC] text-[#2C2825] hover:border-[#CCC4B8] hover:bg-[#FAF8F5]'
      }`}
    >
      {children}
    </button>
  );
}

function Question({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3.5">
      <div className="w-6 h-6 shrink-0 rounded-full bg-[#F5ECE3] text-[#701A23] font-semibold text-[11.5px] flex items-center justify-center font-dm-sans mt-0.5 select-none shadow-2xs">
        {n}
      </div>
      <div className="flex-1 min-w-0">
        <h2 className="font-dm-sans font-semibold text-[13px] text-[#1A1918] mb-0.5">{title}</h2>
        {hint && <p className="font-dm-sans text-[11px] text-[#78726A] mb-2">{hint}</p>}
        {children}
      </div>
    </div>
  );
}

export default function OnboardingPage() {
  useAuthGuard();
  const [loading, setLoading] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [role, setRole] = useState('');
  const [activity, setActivity] = useState('');
  const [ambition, setAmbition] = useState('');
  const [timeline, setTimeline] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [geography, setGeography] = useState('');
  const [language, setLanguage] = useState('English');

  useEffect(() => {
    // Users who already have a goal skip this page unless specifically navigated to set up a new goal
    const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    if (params?.get("force") === "1" || params?.get("setup") === "1") return;

    api.getAmbitions()
      .then((res) => {
        if (res.ambitions.length > 0) window.location.replace("/today");
      })
      .catch((err: unknown) => console.error("Could not check existing goals:", err));
  }, []);

  const toggleCategory = (c: string) => setCategories((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!role || !activity.trim() || ambition.trim().length < 5 || !timeline) {
      setValidationError("Please tell us who you are, what you do, your main goal and when you want it by.");
      return;
    }
    if (categories.length === 0) {
      setValidationError("Please pick at least one topic you want updates about.");
      return;
    }
    setValidationError(null);
    setLoading(true);
    const formData = new FormData();
    formData.append('role', role);
    formData.append('activity', activity);
    formData.append('ambition', ambition);
    formData.append('direction', '');
    formData.append('timeline', timeline);
    formData.append('categories', JSON.stringify(categories));
    formData.append('geography', geography.trim());
    formData.append('depth', '');
    formData.append('bidiLang', language);
    formData.append('reportLang', language);

    try {
      const result = await saveOnboarding(formData);
      if (result?.error) {
        setValidationError(result.error);
        setLoading(false);
      }
    } catch (err: unknown) {
      console.error(err);
      setValidationError("We could not save your goal. Please check your internet and try again.");
      setLoading(false);
    }
  };

  return (
    <div className="h-screen w-screen overflow-hidden relative bg-[#FAF8F5] flex items-center justify-center p-3 sm:p-6 selection:bg-[#701A23]/15 selection:text-[#701A23] font-dm-sans">
      <div className="absolute inset-0 z-0 pointer-events-none select-none">
        <Image src="/images/onboarding_visual.png" fill priority className="w-full h-full object-cover object-center opacity-45" alt="" />
      </div>

      <main className="relative z-10 w-full max-w-[720px] max-h-[90vh] sm:max-h-[88vh] bg-white/95 backdrop-blur-md rounded-2xl sm:rounded-[28px] shadow-2xl border border-[#EBE5DC]/90 flex flex-col overflow-hidden">
        {/* Pinned Card Header */}
        <div className="px-5 sm:px-8 pt-5 pb-4 border-b border-[#F0EAE1] shrink-0 bg-white/80 backdrop-blur-xs">
          <div className="flex items-center justify-between mb-1">
            <Link href="/today" className="inline-block group">
              <Image
                src="/images/logo.png"
                alt="Ambition Gazette"
                width={125}
                height={50}
                className="w-[115px] sm:w-[130px] h-auto object-contain mix-blend-multiply"
                priority
              />
            </Link>
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#701A23] bg-[#F8EAE7] px-2.5 py-0.5 rounded-full border border-[#F0D5D3]">
              Ambition Setup
            </span>
          </div>

          <h1 className="font-sans text-[21px] sm:text-[24.5px] leading-[1.15] tracking-tight text-[#1A1918] mt-2">
            What are you <span className="text-[#701A23]">working toward?</span>
          </h1>
          <p className="mt-1 text-[11.5px] sm:text-[12px] text-[#5A554E] leading-relaxed">
            Five quick questions, about a minute. Then we check the news every morning and warn you only when something could break what your plan depends on. Most days we will tell you nothing changed.
          </p>

          {validationError && (
            <div role="alert" className="mt-3 p-2.5 rounded-xl bg-[#FCF4F4] border border-[#F0D5D3] text-[#701A23] text-xs font-dm-sans flex items-center justify-between gap-2 animate-in fade-in">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span className="font-medium">{validationError}</span>
              </div>
              <button type="button" onClick={() => setValidationError(null)} className="p-1 cursor-pointer shrink-0" aria-label="Dismiss message">
                <X size={12} strokeWidth={2.5} />
              </button>
            </div>
          )}
        </div>

        {/* Inner Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto px-5 sm:px-8 py-5 space-y-6">
            <Question n={1} title="Who are you?">
              <div className="flex flex-wrap gap-2">
                {ROLES.map((r) => <Chip key={r} active={role === r} onClick={() => setRole(r)}>{r}</Chip>)}
              </div>
            </Question>

            <Question n={2} title="What do you do right now?" hint="Your job, business or what you study.">
              <input value={activity} onChange={(e) => setActivity(e.target.value)} placeholder="Example: Final-year computer science student" className={INPUT} />
            </Question>

            <Question n={3} title="What is your main goal?" hint="One sentence is enough.">
              <input value={ambition} onChange={(e) => setAmbition(e.target.value)} placeholder="Example: Get a job as an AI engineer" className={INPUT} />
            </Question>

            <Question n={4} title="When do you want it by?">
              <div className="flex flex-wrap gap-2">
                {TIMELINES.map((t) => <Chip key={t} active={timeline === t} onClick={() => setTimeline(t)}>{t}</Chip>)}
              </div>
            </Question>

            <Question n={5} title="What should we watch the news for?" hint="Pick all that matter to your goal.">
              <div className="flex flex-wrap gap-2">
                {CATEGORIES.map((c) => <Chip key={c} active={categories.includes(c)} onClick={() => toggleCategory(c)}>{c}</Chip>)}
              </div>
            </Question>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pl-9">
              <label className="text-[11.5px] font-semibold text-[#3D3A36] font-dm-sans">
                Where are you based? <span className="text-[#8A847C] font-normal">(optional)</span>
                <input value={geography} onChange={(e) => setGeography(e.target.value)} placeholder="Example: India" className={`${INPUT} mt-1`} />
              </label>
              <div className="text-[11.5px] font-semibold text-[#3D3A36] font-dm-sans">
                Language for your updates
                <GazetteSelect
                  value={language}
                  onChange={setLanguage}
                  aria-label="Language for your updates"
                  className="text-[12.5px] mt-1"
                  options={VOICE_LANGUAGES.map((l) => ({ value: l, label: l }))}
                />
              </div>
            </div>
          </div>

          {/* Pinned Card Footer */}
          <div className="px-5 sm:px-8 py-3.5 border-t border-[#F0EAE1] bg-white/95 backdrop-blur-xs shrink-0 flex items-center justify-between">
            <span className="text-xs text-[#7A756E] hidden sm:inline">Takes ~1 minute to personalize</span>
            <button
              type="submit"
              disabled={loading}
              className="bg-[#701A23] hover:bg-[#58141B] text-white px-6 py-2.5 rounded-full font-semibold text-[12.5px] flex items-center gap-2 transition-all shadow-md disabled:opacity-60 cursor-pointer font-dm-sans ml-auto active:scale-95"
            >
              <span>{loading ? 'Setting things up...' : 'Start my daily updates'}</span>
              <ArrowRight size={14} />
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
