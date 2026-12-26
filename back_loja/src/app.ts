import { Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { AdminGuard, AuthController, AuthService, SessionGuard } from './auth';
import { Database } from './database';
import { EstoqueController, EstoqueService } from './estoque';

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }])],
  controllers: [AuthController, EstoqueController],
  providers: [Database, AuthService, SessionGuard, AdminGuard, EstoqueService,
    { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}

export async function criarAplicacao(): Promise<NestExpressApplication> {
  const production = process.env['NODE_ENV'] === 'production';
  const origin = process.env['APP_ORIGIN'] ?? (production ? '' : 'http://localhost:4200');
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new Error('APP_ORIGIN deve ser uma origem válida.');
  }
  if (url.origin !== origin || (production && url.protocol !== 'https:')) {
    throw new Error('APP_ORIGIN deve ser uma origem exata, com HTTPS em produção.');
  }
  const proxyHops = Number(process.env['TRUST_PROXY_HOPS'] ?? 0);
  if (!Number.isSafeInteger(proxyHops) || proxyHops < 0) throw new Error('TRUST_PROXY_HOPS inválido.');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  app.disable('x-powered-by');
  if (proxyHops > 0) app.set('trust proxy', proxyHops);
  app.use(helmet());
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('origin') !== origin) {
      res.status(403).json({ message: 'Origem não autorizada.' });
      return;
    }
    next();
  });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  return app;
}
