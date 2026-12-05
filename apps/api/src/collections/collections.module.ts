import { Module } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { DatabaseModule } from '../database/database.module.js';
import { CollectionsController } from './collections.controller.js';
import { CollectionsService } from './collections.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [CollectionsController],
  providers: [CollectionsService, AuthGuard],
})
export class CollectionsModule {}
