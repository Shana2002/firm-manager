import { Module } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { pgPoolProvider } from './pg-pool.provider.js';
import { PostingController } from './posting.controller.js';
import { PostingService } from './posting.service.js';

@Module({
  controllers: [PostingController],
  providers: [pgPoolProvider, PostingService, AuthGuard],
  exports: [PostingService],
})
export class PostingModule {}
