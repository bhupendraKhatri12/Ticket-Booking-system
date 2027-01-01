import {
  ClassSerializerInterceptor,
  ValidationPipe,
  VersioningType,
  type INestApplication,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import helmet from 'helmet';
import type { AllConfigType } from './config/config.type.js';
import { loadShedding } from './utils/load-shedding.js';
import validationOptions from './utils/validation-options.js';

/** Settings shared by the real server and the end-to-end tests. */
export function configureApp(app: INestApplication): INestApplication {
  const configService = app.get(ConfigService<AllConfigType>);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  const corsOrigins = configService.getOrThrow('app.corsOrigins', {
    infer: true,
  });
  app.enableCors({
    origin: corsOrigins.includes('*') ? '*' : corsOrigins,
  });

  // After CORS, so that a browser can read the refusal.
  app.use(
    loadShedding({
      maxReads: configService.getOrThrow('app.maxConcurrentReads', {
        infer: true,
      }),
      maxWrites: configService.getOrThrow('app.maxConcurrentWrites', {
        infer: true,
      }),
      maxLive: configService.getOrThrow('app.maxLiveConnections', {
        infer: true,
      }),
    }),
  );

  app.enableShutdownHooks();
  app.setGlobalPrefix(
    configService.getOrThrow('app.apiPrefix', { infer: true }),
  );
  app.enableVersioning({ type: VersioningType.URI });
  app.useGlobalPipes(new ValidationPipe(validationOptions));
  app.useGlobalInterceptors(new ClassSerializerInterceptor(app.get(Reflector)));
  return app;
}
