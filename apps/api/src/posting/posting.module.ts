import { Module } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { DatabaseModule } from '../database/database.module.js';
import { PostingController } from './posting.controller.js';
import { PostingService } from './posting.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [PostingController],
  providers: [PostingService, AuthGuard],
  exports: [PostingService],
})
export class PostingModule {}
