import { Body, Controller, HttpCode, Inject, Injectable, Logger, Module, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { perHour } from '../common/app-throttler.guard';
import { envInt } from '../common/env';
import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { createTransport, type Transporter } from 'nodemailer';

export const FEEDBACK_CATEGORIES = ['bug', 'idea', 'content', 'question', 'other'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

const CATEGORY_LABEL: Record<FeedbackCategory, string> = {
  bug: 'Bug report',
  idea: 'Feature idea',
  content: 'Content correction',
  question: 'Question',
  other: 'Other',
};

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class FeedbackDto {
  @IsIn(FEEDBACK_CATEGORIES as unknown as string[], { message: 'Choose what your feedback is about.' })
  category: FeedbackCategory;

  @IsString()
  @Transform(trim)
  @MinLength(10, { message: 'Please write at least 10 characters.' })
  @MaxLength(4000, { message: 'Please keep your message under 4000 characters.' })
  message: string;

  @IsOptional()
  @IsString()
  @Transform(trim)
  @MaxLength(80)
  name?: string;

  /** Optional. Used as the Reply-To address so the maintainer can answer. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() || undefined : value))
  @IsEmail({}, { message: 'That email address doesn’t look right.' })
  @MaxLength(254)
  email?: string;

  /** The page the user was on, to help reproduce bugs. */
  @IsOptional()
  @IsString()
  @Transform(trim)
  @MaxLength(200)
  page?: string;

  /** Honeypot: real users never see or fill this field. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}

/** Strip anything that could break out of a header or a one-line field. */
export const oneLine = (s: string | undefined, max = 120) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

@Injectable()
export class FeedbackService {
  private readonly log = new Logger(FeedbackService.name);
  private transport?: Transporter;

  /** Where feedback is delivered. */
  get recipient() {
    return process.env.FEEDBACK_TO?.trim() || 'feedback@simulator.lankystocks.com';
  }

  get configured() {
    return Boolean(process.env.SMTP_HOST);
  }

  /** Lets tests inject a fake transport. */
  setTransport(t: Transporter) {
    this.transport = t;
  }

  private getTransport(): Transporter {
    if (!this.transport) {
      const port = Number(process.env.SMTP_PORT ?? 587);
      this.transport = createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? '' } : undefined,
      });
    }
    return this.transport;
  }

  async send(dto: FeedbackDto, meta: { userAgent?: string } = {}) {
    // Honeypot tripped: pretend success so bots don't learn anything.
    if (dto.website) return;

    if (!this.configured && !this.transport) {
      this.log.error('Feedback received but SMTP_HOST is not configured.');
      throw new ServiceUnavailableException('Feedback can’t be sent right now. Please email us directly instead.');
    }

    const name = oneLine(dto.name, 80);
    const subject = `[OS Lab] ${CATEGORY_LABEL[dto.category]}: ${oneLine(dto.message, 60)}`;
    const text = [
      `Category: ${CATEGORY_LABEL[dto.category]}`,
      `From:     ${name || 'Anonymous'}${dto.email ? ` <${dto.email}>` : ' (no email given)'}`,
      `Page:     ${oneLine(dto.page, 200) || 'unknown'}`,
      `Browser:  ${oneLine(meta.userAgent, 200) || 'unknown'}`,
      '',
      dto.message,
    ].join('\n');

    try {
      await this.getTransport().sendMail({
        from: process.env.SMTP_FROM?.trim() || `OS Lab Feedback <${this.recipient}>`,
        to: this.recipient,
        replyTo: dto.email ? (name ? { name: name.replace(/["<>]/g, ''), address: dto.email } : dto.email) : undefined,
        subject,
        text,
      });
    } catch (err) {
      this.log.error(`Could not deliver feedback: ${(err as Error).message}`);
      throw new ServiceUnavailableException('Feedback can’t be sent right now. Please email us directly instead.');
    }
  }
}

@Controller('feedback')
export class FeedbackController {
  constructor(@Inject(FeedbackService) private readonly feedback: FeedbackService) {}

  /** Public: guests can send feedback too. 15 messages per hour per signed-in account, or per IP for guests (a classroom shares one IP). */
  @Post()
  @HttpCode(202)
  @Throttle(perHour(() => envInt('RATE_LIMIT_FEEDBACK_PER_HOUR', 15)))
  async submit(@Body() dto: FeedbackDto, @Req() req: { headers: Record<string, string | string[] | undefined> }) {
    const ua = req.headers['user-agent'];
    await this.feedback.send(dto, { userAgent: Array.isArray(ua) ? ua[0] : ua });
    return { ok: true };
  }
}

@Module({ controllers: [FeedbackController], providers: [FeedbackService] })
export class FeedbackModule {}
