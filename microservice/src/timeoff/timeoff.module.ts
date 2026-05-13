import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HttpModule } from '@nestjs/axios';
import { Employee } from './entities/employee.entity';
import { Location } from './entities/location.entity';
import { TimeOffRequest } from './entities/timeoff-request.entity';
import { TimeOffBalance } from './entities/timeoff-balance.entity';
import { IdempotencyRecord } from './entities/idempotency-record.entity';
import { TimeoffService } from './services/timeoff.service';
import { HcmService } from './services/hcm.service';
import { IdempotencyService } from './services/idempotency.service';
import { TimeoffResolver } from './resolvers/timeoff.resolver';
import { HcmController } from './controllers/hcm.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Employee, Location, TimeOffRequest, TimeOffBalance, IdempotencyRecord]),
    HttpModule,
  ],
  providers: [TimeoffService, HcmService, IdempotencyService, TimeoffResolver],
  controllers: [HcmController],
})
export class TimeoffModule {}
