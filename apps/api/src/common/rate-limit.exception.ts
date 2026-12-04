import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { Response } from 'express';
import { BusyException } from './async-limiter';

/** 429 with a retry hint. Thrown by the sign-in/registration limiter. */
export class RateLimitException extends HttpException {
  constructor(
    message: string,
    readonly retryAfterSeconds: number,
  ) {
    super({ statusCode: HttpStatus.TOO_MANY_REQUESTS, error: 'Too Many Requests', message, retryAfterSeconds }, HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** Adds the standard `Retry-After` header to 429 and "busy" 503 responses, then lets Nest format the body as usual. */
@Catch(RateLimitException, BusyException)
export class RetryAfterFilter implements ExceptionFilter {
  catch(exception: RateLimitException | BusyException, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil(exception.retryAfterSeconds))));
    res.status(exception.getStatus()).json(exception.getResponse());
  }
}
