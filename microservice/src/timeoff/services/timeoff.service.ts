import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { TimeOffRequest } from '../entities/timeoff-request.entity';
import { TimeOffBalance } from '../entities/timeoff-balance.entity';
import { HcmService } from './hcm.service';
import { EmployeeDashboard } from '../resolvers/timeoff.resolver';

@Injectable()
export class TimeoffService {
  private readonly logger = new Logger(TimeoffService.name);

  constructor(
    @InjectRepository(TimeOffRequest)
    private readonly requestRepo: Repository<TimeOffRequest>,
    @InjectRepository(TimeOffBalance)
    private readonly balanceRepo: Repository<TimeOffBalance>,
    private readonly hcmService: HcmService,
    private readonly dataSource: DataSource,
  ) {}

  async getEmployeeDashboard(employeeId: string, locationId: string): Promise<EmployeeDashboard> {
    const balances = await this.balanceRepo.findOne({ where: { employeeId, locationId } });
    if (!balances) {
      throw new NotFoundException('Balances not found');
    }
    const history = await this.requestRepo.find({ where: { employeeId, locationId }, order: { createdAt: 'DESC' } });
    
    return {
      employeeId,
      locationId,
      balances,
      history,
    };
  }

  async requestTimeOff(employeeId: string, locationId: string, days: number): Promise<TimeOffRequest> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const balance = await queryRunner.manager.findOne(TimeOffBalance, {
        where: { employeeId, locationId },
        lock: { mode: 'optimistic', version: 0 } // TypeORM handles this nicely via @VersionColumn during save
      });

      if (!balance) {
        throw new NotFoundException('Balance record not found');
      }

      if (balance.availableBalance < days) {
        throw new BadRequestException('Insufficient available balance');
      }

      // Optimistic Reservation
      balance.availableBalance -= days;
      balance.reservedBalance += days;
      await queryRunner.manager.save(balance);

      const request = this.requestRepo.create({
        employeeId,
        locationId,
        days,
        status: 'PENDING_MANAGER_APPROVAL',
      });
      const savedRequest = await queryRunner.manager.save(request);

      await queryRunner.commitTransaction();
      return savedRequest;
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async reviewTimeOffRequest(requestId: string, managerId: string, status: string): Promise<TimeOffRequest> {
    if (status !== 'APPROVE' && status !== 'REJECT') {
      throw new BadRequestException('Invalid status');
    }

    const request = await this.requestRepo.findOne({ where: { id: requestId } });
    if (!request) {
      throw new NotFoundException('Request not found');
    }
    
    if (request.status !== 'PENDING_MANAGER_APPROVAL') {
      throw new BadRequestException('Request is not in pending state');
    }

    if (status === 'REJECT') {
      // Rejecting: release reserved balance locally
      await this.dataSource.transaction(async manager => {
        const balance = await manager.findOne(TimeOffBalance, { where: { employeeId: request.employeeId, locationId: request.locationId }});
        balance.reservedBalance -= request.days;
        balance.availableBalance += request.days;
        await manager.save(balance);

        request.status = 'REJECTED_BY_MANAGER';
        await manager.save(request);
      });
      return request;
    } else {
      // Approve: trigger Saga
      request.status = 'APPROVED_BY_MANAGER';
      await this.requestRepo.save(request);

      // Async sync to HCM (Saga execution)
      this.syncWithHcmAsync(request);

      return request;
    }
  }

  private async syncWithHcmAsync(request: TimeOffRequest) {
    const success = await this.hcmService.syncTimeOffRequest(request.employeeId, request.locationId, request.days);
    
    await this.dataSource.transaction(async manager => {
      const balance = await manager.findOne(TimeOffBalance, { where: { employeeId: request.employeeId, locationId: request.locationId }});
      const currentRequest = await manager.findOne(TimeOffRequest, { where: { id: request.id }});

      if (success) {
        // Commit reservation permanently
        balance.reservedBalance -= currentRequest.days;
        currentRequest.status = 'SYNCED_WITH_HCM';
      } else {
        // Compensating Transaction
        this.logger.warn(`HCM rejected request ${currentRequest.id}. Rolling back.`);
        balance.reservedBalance -= currentRequest.days;
        balance.availableBalance += currentRequest.days;
        currentRequest.status = 'FAILED_HCM_REJECTION';
      }
      
      await manager.save(balance);
      await manager.save(currentRequest);
    });
  }
}
