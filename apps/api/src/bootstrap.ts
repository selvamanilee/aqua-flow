import { INestApplication, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { env } from './core/env';
import { createLogger } from './core/logger';
import { modelSchemas } from './core/openapi';

/** Everything that main.ts, the tests and the documentation generator must configure identically. */
export function configure(app: NestExpressApplication): NestExpressApplication {
  const e = env();
  app.set('trust proxy', e.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: e.APP_ENV === 'production' ? undefined : false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '1mb' });
  app.enableCors({ origin: e.CORS_ORIGINS, credentials: true, maxAge: 600, allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Aqua-Scope', 'X-Request-Id', 'X-Requested-With', 'X-Tenant-Id', 'X-Token-Transport'], exposedHeaders: ['Content-Disposition', 'Idempotent-Replay', 'X-Request-Id'] });
  app.setGlobalPrefix('api/v1', { exclude: [{ path: 'health/live', method: RequestMethod.GET }, { path: 'health/ready', method: RequestMethod.GET }, { path: 'metrics', method: RequestMethod.GET }] });
  // By default Nest ends itself with a signal, which the kernel ignores for the first process of a container.
  app.enableShutdownHooks([], { useProcessExit: true });
  return app;
}
export async function createApp(options: { logger?: false } = {}): Promise<NestExpressApplication> {
  return configure(await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, logger: options.logger === false ? false : createLogger(), bodyParser: true }));
}
export function openApi(app: INestApplication): OpenAPIObject {
  const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('AquaFlow API').setVersion('1.0.0')
    .setDescription('Marketplace, RO services and distribution. Errors share one envelope. Money is a decimal string in INR. Lists accept page, pageSize, q, sort (field or -field), from, to and the filters named by each endpoint. POST requests accept an Idempotency-Key header and replay the first answer for 24 hours.')
    .addBearerAuth().addServer(env().PUBLIC_API_URL).build(), { operationIdFactory: (controller, method) => `${controller.replace(/Controller$/, '')}_${method}` });
  doc.components = { ...doc.components, schemas: { ...doc.components?.schemas, ...modelSchemas() } };
  return doc;
}
export function serveDocs(app: INestApplication): void { SwaggerModule.setup('api/docs', app, () => openApi(app), { jsonDocumentUrl: 'api/docs-json', customSiteTitle: 'AquaFlow API' }); }
