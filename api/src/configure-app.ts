import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';

/** Settings shared by the real server and the end-to-end tests. */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableShutdownHooks();
  return app;
}
