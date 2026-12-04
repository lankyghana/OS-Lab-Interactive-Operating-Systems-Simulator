'use client';

import type { ComponentType } from 'react';
import { InstallBanner } from '@/components/pwa/install-banner';
import { MediaCardGrid, type MediaAspect, type MediaCardItem } from '@/components/gallery/media-card-grid';
import { ModulePlate } from '@/components/gallery/plates';
import { AppLink, useNavigate } from '@/lib/router';
import { useProgress, type ModuleId, type ProgressState } from '@/lib/progress';
import { MODULES, moduleById } from '@/content/modules';
import { TOPICS, topicsFor } from '@/content/topics';
import { QUIZZES } from '@/content/quizzes';
import { timeAgo } from '@/lib/utils';
import { IconArrowRight, IconBook, IconCpu, IconDisk, IconLayers, IconMemory, IconProcess, IconUser } from '@/components/icons';

export const MODULE_ICONS: Record<ModuleId, ComponentType<{ size?: number }>> = {
  process: IconProcess,
  cpu: IconCpu,
  memory: IconMemory,
  paging: IconLayers,
  disk: IconDisk,
};

/**
 * Module mastery (0–100): 40% topics read, 30% simulators used (capped at 3 runs),
 * 30% best quiz score.
 */
export function moduleMastery(s: ProgressState, id: ModuleId): number {
  const topics = topicsFor(id);
  const read = topics.filter((t) => s.topicsRead.includes(t.slug)).length / Math.max(1, topics.length);
  const sims = Math.min(3, s.simulations.filter((x) => x.module === id).length) / 3;
  const quiz = Math.max(0, ...s.quizzes.filter((q) => q.module === id).map((q) => q.score / q.total));
  return Math.round((read * 0.4 + sims * 0.3 + quiz * 0.3) * 100);
}

export const SWATCH: Record<ModuleId | 'practice', string> = {
  process: '#b0aea5',
  cpu: '#6a9bcc',
  memory: '#d97757',
  paging: '#788c5d',
  disk: '#c96a8a',
  practice: '#c4a35a',
};

const ASPECT: Record<ModuleId | 'practice', MediaAspect> = {
  cpu: 'tall',
  process: 'square',
  memory: 'portrait',
  paging: 'portrait',
  disk: 'landscape',
  practice: 'square',
};

export function DashboardPage() {
  const s = useProgress();
  const navigate = useNavigate();
  const firstName = s.user?.name.split(' ')[0];
  const recent = Object.entries(s.visits)
    .sort((a, b) => (b[1] ?? '').localeCompare(a[1] ?? ''))
    .slice(0, 4)
    .map(([id, at]) => ({ module: MODULES.find((m) => m.id === id)!, at: at! }));
  const recommended = TOPICS.filter((t) => !s.topicsRead.includes(t.slug)).slice(0, 3);
  const quizAvg = s.quizzes.length ? Math.round((s.quizzes.reduce((a, q) => a + q.score / q.total, 0) / s.quizzes.length) * 100) : null;

  const moduleCards: MediaCardItem[] = [
    ...MODULES.map((m) => {
      const firstTopic = topicsFor(m.id)[0];
      return {
        id: m.id,
        title: m.name,
        media: <ModulePlate module={m.id} />,
        chip: m.algorithms.join(' · '),
        chipSwatch: SWATCH[m.id],
        prompt: m.description,
        aspectRatio: ASPECT[m.id],
        viewLabel: 'Open lab',
        onView: () => navigate(m.href),
        secondary: { label: `Read about ${m.name}`, icon: <IconBook size={15} />, onClick: () => navigate(`/learn/${firstTopic.slug}`) },
        caption: (
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-[16px] font-semibold">{m.name}</p>
            <p className="shrink-0 text-[13.5px] text-muted tabular">{moduleMastery(s, m.id)}% mastery</p>
          </div>
        ),
      };
    }),
    {
      id: 'practice',
      title: 'Practice',
      media: <ModulePlate module="practice" />,
      chip: `${Object.values(QUIZZES).flat().length} quiz questions`,
      chipSwatch: SWATCH.practice,
      prompt: 'Freshly generated exam-style exercises, checked against the simulation engine, with a worked solution for every one.',
      aspectRatio: ASPECT.practice,
      viewLabel: 'Start practising',
      onView: () => navigate('/practice'),
      caption: (
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[16px] font-semibold">Practice</p>
          <p className="shrink-0 text-[13.5px] text-muted">Exercises and quizzes</p>
        </div>
      ),
    },
  ];

  const readNext: MediaCardItem[] = recommended.map((t) => ({
    id: t.slug,
    title: t.title,
    media: <ModulePlate module={t.module} algorithm={'algorithm' in t.example ? t.example.algorithm : undefined} />,
    chip: moduleById(t.module).name,
    chipSwatch: SWATCH[t.module],
    prompt: t.summary,
    aspectRatio: 'landscape',
    viewLabel: 'Read',
    onView: () => navigate(`/learn/${t.slug}`),
    caption: <p className="text-[15px] font-semibold">{t.title}</p>,
  }));

  const [latest, ...earlier] = recent;
  const topicPct = Math.round((s.topicsRead.length / Math.max(1, TOPICS.length)) * 100);
  const stats = [
    { label: 'Simulations', value: String(s.simulations.length) },
    { label: 'Exercises', value: String(s.exercises.length) },
    { label: 'Quiz average', value: quizAvg !== null ? `${quizAvg}%` : '—' },
  ];
  const LatestIcon = latest ? MODULE_ICONS[latest.module.id] : null;
  const latestColor = latest ? SWATCH[latest.module.id] : SWATCH.process;

  return (
    <>
      <InstallBanner />

      <header className="mb-12 grid gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-stretch lg:gap-10">
        <div className="flex flex-col justify-center">
          <p className="mb-4 inline-flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.14em] text-brand-ink">
            <span aria-hidden className="h-px w-6 bg-brand" />
            Interactive OS lab
          </p>
          <h1 className="text-[36px] font-bold leading-[1.05] tracking-tight [text-wrap:balance] sm:text-[52px]">
            {firstName ? `Welcome back, ${firstName}` : 'Learn operating systems by running them'}
          </h1>
          <p className="mt-5 max-w-xl text-[18px] leading-[1.6] text-ink/75">
            Pick a lab, watch the algorithm work, then check yourself.
          </p>

          <div className="mt-8 max-w-xl" aria-label="Learning progress">
            <div className="mb-2 flex items-baseline justify-between text-[14px]">
              <span className="font-semibold text-ink">
                {s.topicsRead.length} <span className="font-normal text-muted">of {TOPICS.length} topics read</span>
              </span>
              <span className="tabular text-muted">{topicPct}%</span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={TOPICS.length}
              aria-valuenow={s.topicsRead.length}
              aria-label="Topics read"
              className="h-2.5 overflow-hidden rounded-full bg-ink/[0.09]"
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-brand to-brand-ink transition-[width] duration-700 ease-out"
                style={{ width: `${Math.max(topicPct, s.topicsRead.length ? 3 : 0)}%` }}
              />
            </div>
            <dl className="mt-5 grid grid-cols-3 gap-3">
              {stats.map((x) => (
                <div key={x.label} className="rounded-xl border border-line bg-surface/60 px-3.5 py-2.5">
                  <dd className="text-[20px] font-semibold leading-none tabular">{x.value}</dd>
                  <dt className="mt-1.5 text-[12.5px] text-muted">{x.label}</dt>
                </div>
              ))}
            </dl>
          </div>

          {!s.user && (
            <p className="mt-6 flex max-w-xl items-center gap-2 text-[13.5px] leading-snug text-muted">
              <IconUser size={14} />
              <span>
                Guest mode: progress stays in this browser.{' '}
                <AppLink href="/sign-up" className="font-semibold text-ink underline decoration-ink/30 underline-offset-4 hover:decoration-ink">
                  Create an account
                </AppLink>{' '}
                to sync it.
              </span>
            </p>
          )}
        </div>

        {latest && LatestIcon && (
          <AppLink
            href={latest.module.href}
            className="group relative flex flex-col justify-between overflow-hidden rounded-3xl border border-line bg-surface p-7 transition-colors hover:border-ink/25"
          >
            <span
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{ backgroundImage: `radial-gradient(120% 90% at 100% 0%, color-mix(in srgb, ${latestColor} 22%, transparent), transparent 60%)` }}
            />
            <div className="relative">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-semibold uppercase tracking-[0.14em] text-muted">Continue where you left off</span>
                <span className="text-[13px] text-faint">{timeAgo(latest.at)}</span>
              </div>
              <span
                className="mt-6 grid h-14 w-14 place-items-center rounded-2xl border"
                style={{
                  color: latestColor,
                  borderColor: `color-mix(in srgb, ${latestColor} 40%, transparent)`,
                  background: `color-mix(in srgb, ${latestColor} 16%, transparent)`,
                }}
              >
                <LatestIcon size={26} />
              </span>
              <h2 className="mt-5 text-[26px] font-semibold leading-tight tracking-tight">{latest.module.name}</h2>
              <p className="mt-2 text-[15px] leading-relaxed text-muted">{latest.module.description}</p>
            </div>
            <div className="relative mt-8 flex items-center justify-between gap-4">
              <span className="inline-flex h-11 items-center gap-2 rounded-full bg-brand px-6 text-[15px] font-semibold text-white transition-colors group-hover:bg-brand-ink">
                Continue
                <IconArrowRight size={16} />
              </span>
              <span className="tabular text-[13.5px] text-muted">{moduleMastery(s, latest.module.id)}% mastery</span>
            </div>
          </AppLink>
        )}
      </header>

      {earlier.length > 0 && (
        <section aria-labelledby="recent-h" className="mb-12">
          <h2 id="recent-h" className="mb-3 text-[13px] font-semibold uppercase tracking-[0.14em] text-muted">
            Recent activity
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {earlier.map(({ module, at }) => {
              const Icon = MODULE_ICONS[module.id];
              const color = SWATCH[module.id];
              return (
                <li key={module.id}>
                  <AppLink
                    href={module.href}
                    className="flex items-center gap-3 rounded-2xl border border-line bg-surface/60 p-3 transition-colors hover:border-ink/25 hover:bg-surface"
                  >
                    <span
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-xl"
                      style={{ color, background: `color-mix(in srgb, ${color} 16%, transparent)` }}
                    >
                      <Icon size={18} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold">{module.name}</span>
                      <span className="block text-[13px] text-faint">{timeAgo(at)}</span>
                    </span>
                    <IconArrowRight size={15} />
                  </AppLink>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section aria-labelledby="labs-h" className="mb-12">
        <h2 id="labs-h" className="mb-4 text-[20px] font-semibold tracking-tight">
          Labs
        </h2>
        <MediaCardGrid items={moduleCards} label="Simulation labs" />
      </section>

      {readNext.length > 0 && (
        <section aria-labelledby="next-h">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 id="next-h" className="text-[20px] font-semibold tracking-tight">
              Read next
            </h2>
            <AppLink href="/learn" className="text-[14px] text-muted hover:text-ink">
              All {TOPICS.length} topics →
            </AppLink>
          </div>
          <MediaCardGrid items={readNext} label="Recommended topics" />
        </section>
      )}

      <p className="mt-10 border-t border-line pt-6 text-[15px] text-muted">
        Going deeper? The{' '}
        <AppLink href="/resources" className="font-semibold text-ink underline decoration-ink/30 underline-offset-4 hover:decoration-ink">
          resource library
        </AppLink>{' '}
        collects the best free textbooks, university courses and video series on operating systems.
      </p>
    </>
  );
}
