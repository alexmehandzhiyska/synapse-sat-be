import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { DataSource } from 'typeorm';

async function bootstrap() {
    const app = await NestFactory.create<NestExpressApplication>(AppModule);

    // Render sits in front of the app, so rate limits must use the client IP it forwards
    app.set('trust proxy', 1);

    app.enableCors({
        origin: process.env.FRONTEND_URL ?? 'http://localhost:5173',
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization'],
    });

    app.useGlobalPipes(
        new ValidationPipe({
            whitelist: true,
            transform: true,
        }),
    );

    const dataSource = app.get(DataSource);

    if (dataSource.isInitialized) {
        console.log('Connected');
    } else {
        console.log('Not connected');
    }

    await app.listen(process.env.PORT ?? 5500, '0.0.0.0');
}

bootstrap();
