import type { Metadata } from 'next';
import { HelpPage } from '@/features/help/help-page';

export const metadata: Metadata = { title: 'Help & Feedback', description: 'Answers to common questions about OS Lab, and a way to send feedback to the team.' };
export default function Page() {
  return <HelpPage />;
}
