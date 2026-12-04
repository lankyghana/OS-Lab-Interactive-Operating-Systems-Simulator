import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ServiceUnavailableException } from '@nestjs/common';
import { FeedbackDto, FeedbackService, oneLine } from '../src/feedback/feedback.module';

const dto = (o: Partial<FeedbackDto> = {}) =>
  plainToInstance(FeedbackDto, { category: 'bug', message: 'The FCFS average is wrong for my example.', ...o });

const fakeTransport = (impl?: () => Promise<unknown>) => {
  const sendMail = vi.fn(impl ?? (async () => ({})));
  return { sendMail } as unknown as import('nodemailer').Transporter & { sendMail: typeof sendMail };
};

describe('FeedbackService', () => {
  it('delivers to feedback@simulator.lankystocks.com by default', async () => {
    delete process.env.FEEDBACK_TO;
    const svc = new FeedbackService();
    const t = fakeTransport();
    svc.setTransport(t);
    await svc.send(dto({ name: 'Ama', email: 'ama@example.com', page: '/cpu' }), { userAgent: 'Vitest' });
    expect(t.sendMail).toHaveBeenCalledTimes(1);
    const mail = t.sendMail.mock.calls[0][0];
    expect(mail.to).toBe('feedback@simulator.lankystocks.com');
    expect(mail.replyTo).toEqual({ name: 'Ama', address: 'ama@example.com' });
    expect(mail.subject).toContain('Bug report');
    expect(mail.text).toContain('Page:     /cpu');
    expect(mail.text).toContain('The FCFS average is wrong');
  });

  it('allows the recipient to be overridden by FEEDBACK_TO', async () => {
    process.env.FEEDBACK_TO = 'team@example.com';
    const svc = new FeedbackService();
    const t = fakeTransport();
    svc.setTransport(t);
    await svc.send(dto());
    expect(t.sendMail.mock.calls[0][0].to).toBe('team@example.com');
    delete process.env.FEEDBACK_TO;
  });

  it('keeps header injection out of the subject', async () => {
    const svc = new FeedbackService();
    const t = fakeTransport();
    svc.setTransport(t);
    await svc.send(dto({ message: 'hello\r\nBcc: victim@example.com\nrest of message', name: 'A\r\nBcc: x@y.z', email: 'ama@example.com' }));
    const mail = t.sendMail.mock.calls[0][0];
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(JSON.stringify(mail.replyTo)).not.toMatch(/[\r\n]/);
  });

  it('silently drops honeypot submissions', async () => {
    const svc = new FeedbackService();
    const t = fakeTransport();
    svc.setTransport(t);
    await svc.send(dto({ website: 'http://spam.example' }));
    expect(t.sendMail).not.toHaveBeenCalled();
  });

  it('answers 503 when SMTP is not configured', async () => {
    delete process.env.SMTP_HOST;
    await expect(new FeedbackService().send(dto())).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('answers 503 (without leaking details) when delivery fails', async () => {
    const svc = new FeedbackService();
    svc.setTransport(fakeTransport(async () => Promise.reject(new Error('535 bad credentials for smtp-user'))));
    const err = await svc.send(dto()).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(String(err.message)).not.toContain('535');
  });
});

describe('FeedbackDto', () => {
  it('accepts a minimal valid submission', async () => {
    expect(await validate(dto())).toHaveLength(0);
  });

  it('treats an empty email as not provided', async () => {
    const d = dto({ email: '   ' });
    expect(d.email).toBeUndefined();
    expect(await validate(d)).toHaveLength(0);
  });

  it.each([
    ['too short', { message: 'short' }],
    ['too long', { message: 'x'.repeat(4001) }],
    ['unknown category', { category: 'spam' as never }],
    ['bad email', { email: 'not-an-email' }],
  ])('rejects %s', async (_n, o) => {
    expect((await validate(dto(o))).length).toBeGreaterThan(0);
  });
});

describe('oneLine', () => {
  it('collapses newlines and truncates', () => {
    expect(oneLine('a\r\nb\nc', 10)).toBe('a b c');
    expect(oneLine('x'.repeat(50), 5)).toHaveLength(5);
    expect(oneLine(undefined)).toBe('');
  });
});
