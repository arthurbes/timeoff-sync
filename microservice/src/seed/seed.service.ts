import { Injectable, OnApplicationBootstrap, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Employee } from '../timeoff/entities/employee.entity';
import { Location } from '../timeoff/entities/location.entity';
import { TimeOffBalance } from '../timeoff/entities/timeoff-balance.entity';

@Injectable()
export class SeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    @InjectRepository(Employee)
    private readonly employeeRepo: Repository<Employee>,
    @InjectRepository(Location)
    private readonly locationRepo: Repository<Location>,
    @InjectRepository(TimeOffBalance)
    private readonly balanceRepo: Repository<TimeOffBalance>,
  ) {}

  async onApplicationBootstrap() {
    this.logger.log('Running database seeder...');
    
    // Check if seeded
    const existing = await this.employeeRepo.findOne({ where: { id: 'EMP_A' } });
    if (existing) {
      this.logger.log('Database already seeded. Skipping.');
      return;
    }

    // 1. Seed Locations
    const locX = this.locationRepo.create({ id: 'LOC_X', name: 'Location X' });
    const locY = this.locationRepo.create({ id: 'LOC_Y', name: 'Location Y' });
    const locZ = this.locationRepo.create({ id: 'LOC_Z', name: 'Location Z (Always Fails HCM)' });
    await this.locationRepo.save([locX, locY, locZ]);

    // 2. Seed Employees
    const empA = this.employeeRepo.create({ id: 'EMP_A', name: 'Employee A' });
    const empB = this.employeeRepo.create({ id: 'EMP_B', name: 'Employee B' });
    const empC = this.employeeRepo.create({ id: 'EMP_C', name: 'Employee C' });
    const empD = this.employeeRepo.create({ id: 'EMP_D', name: 'Employee D' });
    await this.employeeRepo.save([empA, empB, empC, empD]);

    // 3. Seed Balances
    const balances = [
      // Scenario 1: The Happy Path
      this.balanceRepo.create({ employeeId: 'EMP_A', locationId: 'LOC_X', availableBalance: 15.0, reservedBalance: 0 }),
      // Scenario 2: The Empty Balance
      this.balanceRepo.create({ employeeId: 'EMP_B', locationId: 'LOC_Y', availableBalance: 0.0, reservedBalance: 0 }),
      // Scenario 3: The Invalid Dimension
      this.balanceRepo.create({ employeeId: 'EMP_C', locationId: 'LOC_Z', availableBalance: 10.0, reservedBalance: 0 }),
      // Scenario 4: The Edge Case
      this.balanceRepo.create({ employeeId: 'EMP_D', locationId: 'LOC_X', availableBalance: 1.0, reservedBalance: 0 }),
    ];

    await this.balanceRepo.save(balances);
    this.logger.log('Database seeding completed successfully.');
  }
}
