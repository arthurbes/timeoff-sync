import { Controller, Post, Body, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { TimeOffBalance } from '../entities/timeoff-balance.entity';
import { IdempotencyService } from '../services/idempotency.service';

@Controller('api/internal/hcm')
export class HcmController {
  constructor(
    @InjectRepository(TimeOffBalance)
    private readonly balanceRepo: Repository<TimeOffBalance>,
    private readonly dataSource: DataSource,
    private readonly idempotencyService: IdempotencyService,
  ) {}

  @Post('webhook/realtime')
  async handleRealtimeWebhook(@Body() payload: any) {
    const { employeeId, locationId, newAvailableBalance, idempotencyKey } = payload;
    if (!employeeId || !locationId || newAvailableBalance == null || !idempotencyKey) {
      throw new BadRequestException('Invalid payload or missing idempotencyKey');
    }

    return this.idempotencyService.executeWithIdempotency(idempotencyKey, async () => {
      await this.dataSource.transaction(async manager => {
        let balance = await manager.findOne(TimeOffBalance, { where: { employeeId, locationId } });
        if (balance) {
          // Sync Override Safety: Respect local reservedBalance
          balance.availableBalance = newAvailableBalance - balance.reservedBalance;
          await manager.save(balance);
        } else {
          // Create new
          balance = this.balanceRepo.create({
            employeeId,
            locationId,
            availableBalance: newAvailableBalance,
            reservedBalance: 0,
          });
          await manager.save(balance);
        }
      });
      return { success: true };
    });
  }

  @Post('batch-sync')
  async handleBatchSync(@Body() payload: any[]) {
    if (!Array.isArray(payload)) {
      throw new BadRequestException('Payload must be an array');
    }

    await this.dataSource.transaction(async manager => {
      for (const record of payload) {
        const { employeeId, locationId, balance: hcmBalance } = record;
        let balance = await manager.findOne(TimeOffBalance, { where: { employeeId, locationId } });
        
        if (balance) {
          // Batch diffing / Reconciliation pattern
          const newLocalAvailable = hcmBalance - balance.reservedBalance;
          if (balance.availableBalance !== newLocalAvailable) {
             balance.availableBalance = newLocalAvailable;
             await manager.save(balance);
          }
        } else {
          balance = this.balanceRepo.create({
            employeeId,
            locationId,
            availableBalance: hcmBalance,
            reservedBalance: 0,
          });
          await manager.save(balance);
        }
      }
    });

    return { success: true, processed: payload.length };
  }
}
