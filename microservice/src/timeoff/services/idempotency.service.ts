import { Injectable, ConflictException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { IdempotencyRecord } from '../entities/idempotency-record.entity';

@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);

  constructor(
    @InjectRepository(IdempotencyRecord)
    private readonly idempotencyRepo: Repository<IdempotencyRecord>,
    private readonly dataSource: DataSource,
  ) {}

  async executeWithIdempotency<T>(
    idempotencyKey: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const now = new Date();
    const lockExpiryMinutes = 2;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // 1. Try to fetch existing record
      let record = await queryRunner.manager.findOne(IdempotencyRecord, {
        where: { idempotencyKey },
      });

      if (record) {
        if (record.status === 'COMPLETED') {
          this.logger.debug(`Idempotency hit: Returning cached response for key ${idempotencyKey}`);
          await queryRunner.commitTransaction();
          return JSON.parse(record.responseBody) as T;
        }

        if (record.status === 'IN_PROGRESS') {
          const ageInMs = now.getTime() - record.lockedAt.getTime();
          const ageInMins = ageInMs / 1000 / 60;
          if (ageInMins < lockExpiryMinutes) {
            throw new ConflictException(`Request with idempotency key ${idempotencyKey} is already in progress. Please back off and try again later.`);
          } else {
            this.logger.warn(`Idempotency lock expired for key ${idempotencyKey}. Proceeding.`);
            record.lockedAt = now;
            await queryRunner.manager.save(record);
          }
        } else if (record.status === 'FAILED') {
          // Retry
          record.status = 'IN_PROGRESS';
          record.lockedAt = now;
          await queryRunner.manager.save(record);
        }
      } else {
        // Create new record
        record = this.idempotencyRepo.create({
          idempotencyKey,
          status: 'IN_PROGRESS',
          lockedAt: now,
        });
        await queryRunner.manager.save(record);
      }

      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();
      await queryRunner.release();
      throw err;
    } finally {
      if (!queryRunner.isReleased) {
        await queryRunner.release();
      }
    }

    // 2. Execute core business logic
    try {
      const result = await operation();
      
      // Update record to COMPLETED
      await this.idempotencyRepo.update({ idempotencyKey }, {
        status: 'COMPLETED',
        responseBody: JSON.stringify(result),
      });

      return result;
    } catch (err) {
      // Update record to FAILED
      await this.idempotencyRepo.update({ idempotencyKey }, {
        status: 'FAILED',
      });
      throw err;
    }
  }
}
