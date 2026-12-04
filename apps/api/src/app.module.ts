import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { PostingModule } from './posting/posting.module.js';

@Module({
  imports: [PostingModule],
  controllers: [HealthController],
})
export class AppModule {}
