import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { parseTrustProxy } from './common/proxy';
import { securityHeaders } from './common/security-headers';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Which proxies may tell us the visitor's address. Per-IP rate limits depend on this being right:
  // see TRUST_PROXY and /diagnostics/client-ip in docs/DEPLOY-CPANEL.md.
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
  app.set('trust proxy', trustProxy);
  app.disable('x-powered-by'); // don't advertise the framework
  app.use(securityHeaders);
  if (trustProxy === true) console.warn('TRUST_PROXY=true: any X-Forwarded-For value is believed, so visitors can forge their IP. Prefer a hop count or address list.');
  if (process.env.IP_DIAGNOSTICS_TOKEN) console.warn('IP_DIAGNOSTICS_TOKEN is set: /diagnostics/client-ip is enabled. Remove it once TRUST_PROXY is verified.');
  app.enableCors({ origin: (process.env.WEB_URL ?? 'http://localhost:3000').split(','), credentials: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  console.log(`OS Lab API listening on http://localhost:${port}`);
}
bootstrap();
