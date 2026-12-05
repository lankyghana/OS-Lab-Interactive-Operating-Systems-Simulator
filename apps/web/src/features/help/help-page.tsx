'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { PageHeader } from '@/components/layout/app-shell';
import { AdSlot } from '@/components/ads/ad-slot';
import { Button } from '@/components/ui/button';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import { AppLink } from '@/lib/router';
import { useProgress } from '@/lib/progress';
import { api, apiEnabled, ApiError } from '@/lib/api';
import { PROJECT } from '@/content/about';
import { IconCheck, IconMessage } from '@/components/icons';

const MIN = 10;
const MAX = 4000;

const CATEGORIES = [
  { id: 'bug', label: 'Something is broken or wrong' },
  { id: 'idea', label: 'An idea or feature request' },
  { id: 'content', label: 'A correction to a Learn topic or quiz' },
  { id: 'question', label: 'A question' },
  { id: 'other', label: 'Something else' },
] as const;
type Category = (typeof CATEGORIES)[number]['id'];

const AREAS = [
  'Not about a specific page',
  'Dashboard',
  'Learn',
  'Process Management',
  'CPU Scheduling',
  'Memory Management',
  'Page Replacement',
  'Disk Scheduling',
  'Practice',
  'Resources',
  'My Progress',
  'Accounts and sign-in',
];

const FAQ: { q: string; a: ReactNode }[] = [
  {
    q: 'Do I need an account?',
    a: 'No. Every simulator, Learn topic and practice exercise works as a guest. Your progress is then kept in this browser only. Sign in if you want it to follow you across devices.',
  },
  {
    q: 'How do I use a simulator?',
    a: 'Pick an algorithm, edit the inputs (or choose a preset), then press Start to watch it run step by step. Most simulators also have a Calculator tab that gives the full results table at once, and a Compare tab that runs every algorithm on the same input.',
  },
  {
    q: 'My answer doesn’t match my textbook. Who is right?',
    a: 'Often neither is wrong: textbooks differ on conventions such as tie-breaks and which end SCAN heads to first. The Learn topic for each algorithm states the convention OS Lab uses. If it still looks like a real mistake, please send it below with the exact input you used.',
  },
  {
    q: 'Where can I read about an algorithm?',
    a: (
      <>
        Open <AppLink href="/learn" className="font-medium underline decoration-ink/30 underline-offset-4">Learn</AppLink> for plain-language explanations with worked examples, or{' '}
        <AppLink href="/resources" className="font-medium underline decoration-ink/30 underline-offset-4">Resources</AppLink> for free books, courses and videos.
      </>
    ),
  },
  {
    q: 'How do practice exercises work?',
    a: 'Practice generates a fresh exercise for the module you choose and checks your answers against the same engine the simulators use. Pick a difficulty, work the problem by hand, then submit it to see a score and the correct answers.',
  },
  {
    q: 'My progress disappeared. What happened?',
    a: 'Guest progress lives in your browser, so clearing site data, using a private window or switching browsers starts you fresh. Signed-in progress is stored on the server and returns when you sign in again.',
  },
  {
    q: 'How do I reset my progress?',
    a: (
      <>
        Go to <AppLink href="/progress" className="font-medium underline decoration-ink/30 underline-offset-4">My Progress</AppLink> and use the clear option. This cannot be undone.
      </>
    ),
  },
  {
    q: 'I found a security problem.',
    a: 'Please don’t post it publicly or use the form below. Follow the private reporting steps in SECURITY.md in the repository.',
  },
];

/** A mailto: link carrying whatever the user already typed, used when the server can't take the message. */
function mailtoHref(category: Category, message: string, area: string) {
  const label = CATEGORIES.find((c) => c.id === category)?.label ?? 'Feedback';
  const body = `${message}\n\n---\nPage: ${area}`;
  return `mailto:${PROJECT.feedbackEmail}?subject=${encodeURIComponent(`[OS Lab] ${label}`)}&body=${encodeURIComponent(body)}`;
}

type Status = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'error'; message: string; fallback: boolean };

function FeedbackForm() {
  const { user } = useProgress();
  const [category, setCategory] = useState<Category>('bug');
  const [area, setArea] = useState(AREAS[0]);
  const [message, setMessage] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState(''); // honeypot
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const enabled = apiEnabled();

  // Prefill from the signed-in account, without overwriting anything the visitor typed.
  useEffect(() => {
    if (!user) return;
    setName((n) => n || user.name);
    setEmail((e) => e || user.email);
  }, [user]);

  const trimmed = message.trim();
  const tooShort = trimmed.length < MIN;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (tooShort || status.kind === 'sending') return;
    setStatus({ kind: 'sending' });
    try {
      await api('/feedback', {
        method: 'POST',
        body: JSON.stringify({
          category,
          message: trimmed,
          page: area,
          ...(name.trim() && { name: name.trim() }),
          ...(email.trim() && { email: email.trim() }),
          website,
        }),
      });
      setStatus({ kind: 'sent' });
      setMessage('');
    } catch (err) {
      const code = err instanceof ApiError ? err.status : 0;
      setStatus({
        kind: 'error',
        message: code === 429 ? 'You’ve sent a few messages already. Please try again in an hour.' : (err as Error).message || 'Something went wrong. Please try again.',
        // The server is down or can't send mail: offer the direct route instead of losing the text.
        fallback: code === 503 || code === 0,
      });
    }
  };

  if (status.kind === 'sent')
    return (
      <div className="rounded-2xl border border-ok/25 bg-ok-soft p-6 text-ok" role="status">
        <p className="flex items-center gap-2 text-[18px] font-semibold">
          <IconCheck size={20} /> Thank you, your feedback was sent.
        </p>
        <p className="mt-2 text-[15.5px] leading-relaxed">
          {email.trim() ? 'If it needs an answer, we’ll reply to the address you gave.' : 'We read every message, though without an email address we can’t reply.'}
        </p>
        <Button variant="outline" className="mt-4" onClick={() => setStatus({ kind: 'idle' })}>
          Send another
        </Button>
      </div>
    );

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5 rounded-2xl border border-line bg-surface p-5 sm:p-6">
      {!enabled && (
        <Alert tone="warn" title="Sending from the page isn’t available in this build">
          This copy runs without the OS Lab server. Write your message below and use the email button to send it from your own mail app.
        </Alert>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Label htmlFor="fb-category">What is it about?</Label>
          <Select id="fb-category" value={category} onChange={(e) => setCategory(e.target.value as Category)}>
            {CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="fb-area">Which part of OS Lab?</Label>
          <Select id="fb-area" value={area} onChange={(e) => setArea(e.target.value)}>
            {AREAS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </Select>
        </div>
      </div>

      <div>
        <Label htmlFor="fb-message">Your message</Label>
        <Textarea
          id="fb-message"
          required
          rows={7}
          maxLength={MAX}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          aria-describedby="fb-message-hint"
          placeholder={category === 'bug' ? 'What did you do, what did you expect, and what happened instead? Include the input you used.' : 'Tell us what’s on your mind.'}
        />
        <p id="fb-message-hint" className="mt-1.5 flex justify-between text-[13px] text-muted">
          <span>{tooShort && message.length > 0 ? `Please write at least ${MIN} characters.` : ' '}</span>
          <span>
            {message.length}/{MAX}
          </span>
        </p>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Label htmlFor="fb-name">Your name (optional)</Label>
          <Input id="fb-name" autoComplete="name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="fb-email">Email, if you’d like a reply (optional)</Label>
          <Input id="fb-email" type="email" autoComplete="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
      </div>

      {/* Honeypot: hidden from people and assistive tech, irresistible to form-filling bots. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </label>
      </div>

      {status.kind === 'error' && (
        <Alert tone="error" title="Your message wasn’t sent">
          {status.message}
          {status.fallback && (
            <>
              {' '}
              <a className="font-medium underline underline-offset-4" href={mailtoHref(category, trimmed, area)}>
                Email it to {PROJECT.feedbackEmail} instead
              </a>
              .
            </>
          )}
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {enabled ? (
          <Button type="submit" size="lg" disabled={tooShort || status.kind === 'sending'}>
            <IconMessage size={17} />
            {status.kind === 'sending' ? 'Sending…' : 'Send feedback'}
          </Button>
        ) : (
          <a
            href={mailtoHref(category, trimmed, area)}
            aria-disabled={tooShort}
            onClick={(e) => tooShort && e.preventDefault()}
            className={`inline-flex h-11 items-center gap-2 rounded-full bg-brand px-6 text-[15px] font-medium text-white hover:bg-brand-ink ${tooShort ? 'pointer-events-none opacity-45' : ''}`}
          >
            <IconMessage size={17} /> Email this message
          </a>
        )}
        <p className="text-[13.5px] text-muted">Goes to the OS Lab team. We don’t share your details.</p>
      </div>
    </form>
  );
}

export function HelpPage() {
  return (
    <div className="max-w-[920px]">
      <PageHeader
        title="Help & Feedback"
        description="Quick answers to the questions we hear most, and a direct line to the team when you need more. Bug reports and ideas both help."
      />

      <div className="flex flex-col gap-12">
        <section aria-labelledby="faq-h">
          <h2 id="faq-h" className="text-[24px] font-semibold tracking-tight">
            Common questions
          </h2>
          <div className="mt-5 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
            {FAQ.map((f) => (
              <details key={f.q} className="group px-5 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[16.5px] font-medium [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <span aria-hidden className="text-[20px] leading-none text-muted transition-transform group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-2 max-w-[70ch] text-[15.5px] leading-relaxed text-ink/85">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section id="feedback" aria-labelledby="feedback-h" className="scroll-mt-20 border-t border-line pt-10">
          <h2 id="feedback-h" className="text-[24px] font-semibold tracking-tight">
            Send feedback
          </h2>
          <p className="mt-2 max-w-[70ch] text-[16.5px] leading-relaxed text-muted">
            Found a wrong answer, a confusing explanation or something missing? Tell us. You can also email{' '}
            <a href={`mailto:${PROJECT.feedbackEmail}`} className="font-medium text-ink underline decoration-ink/30 underline-offset-4">
              {PROJECT.feedbackEmail}
            </a>{' '}
            directly.
          </p>
          <div className="mt-6">
            <FeedbackForm />
          </div>
        </section>
      </div>

      {/* Below the feedback form, so it never sits between the fields and the Send button. */}
      <AdSlot variant="display" className="mt-12" />
    </div>
  );
}
