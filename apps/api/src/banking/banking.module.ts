import { Module } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { DatabaseModule } from '../database/database.module.js';
import { BankingController } from './banking.controller.js';
import { BankingService } from './banking.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [BankingController],
  providers: [BankingService, AuthGuard],
})
export class BankingModule {}
