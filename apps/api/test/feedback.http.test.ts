import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppThrottlerGuard, throttlerOptions } from '../src/common/app-throttler.guard';
import { FeedbackDto, FeedbackModule, FeedbackService } from '../src/feedback/feedback.module';

/** Boots only the feedback module with the same pipe and throttler setup as main.ts / AppModule. */
@Module({
  imports: [ThrottlerModule.forRoot(throttlerOptions()), JwtModule.register({ secret: 'test-secret' }), FeedbackModule],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
class TestAppModule {}

describe('POST /feedback', () => {
  let app: INestApplication;
  let url: string;
  const sendMail = vi.fn(async () => ({}));

  beforeAll(async () => {
    app = await NestFactory.create(TestAppModule, { logger: false });
    // expectedType: vitest's esbuild emits no decorator metadata, which the pipe would normally read the DTO class from.
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, expectedType: FeedbackDto }),
    );
    app.get(FeedbackService).setTransport({ sendMail } as never);
    await app.listen(0);
    url = `${await app.getUrl()}/feedback`.replace('[::1]', 'localhost');
  });
  afterAll(() => app.close());

  const post = (body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const valid = { category: 'idea', message: 'Please add a deadlock simulator.', page: 'Dashboard', website: '' };

  it('rejects invalid input with 400 and sends nothing', async () => {
    for (const bad of [{ ...valid, message: 'short' }, { ...valid, category: 'spam' }, { ...valid, email: 'nope' }, { ...valid, extra: 'field' }]) {
      const res = await post(bad);
      expect(res.status).toBe(400);
    }
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('accepts the exact payload the web form sends', async () => {
    const res = await post({ ...valid, name: 'Ama', email: 'Ama@Example.com' });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true });
    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = (sendMail.mock.calls[0] as unknown as [{ to: string; replyTo: { address: string } }])[0];
    expect(mail.to).toBe('feedback@simulator.lankystocks.com');
    expect(mail.replyTo.address).toBe('ama@example.com');
  });

  it('limits a client to 15 messages per hour (a classroom shares one IP, so not 5)', async () => {
    // Five requests have already been counted above (four 400s and one 202): the throttler counts every hit.
    let sent = 5;
    let status = 0;
    while (sent < 30 && status !== 429) {
      status = (await post(valid)).status;
      sent++;
    }
    expect(status).toBe(429);
    expect(sent).toBe(16); // the 16th request is the first one refused
  });
});
