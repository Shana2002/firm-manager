import { Module } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { DatabaseModule } from '../database/database.module.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [ReportsController],
  providers: [ReportsService, AuthGuard],
  exports: [ReportsService],
})
export class ReportsModule {}
