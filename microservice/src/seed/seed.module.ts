import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SeedService } from './seed.service';
import { Employee } from '../timeoff/entities/employee.entity';
import { Location } from '../timeoff/entities/location.entity';
import { TimeOffBalance } from '../timeoff/entities/timeoff-balance.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Employee, Location, TimeOffBalance])],
  providers: [SeedService],
})
export class SeedModule {}
