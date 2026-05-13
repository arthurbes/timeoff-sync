import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { DataSource } from 'typeorm';
import { TimeOffBalance } from '../src/timeoff/entities/timeoff-balance.entity';

async function bootstrap() {
  process.env.NODE_ENV = 'test';
  const app = await NestFactory.createApplicationContext(AppModule);
  const dataSource = app.get(DataSource);
  dataSource.setOptions({ logging: true });
  const balRepo = dataSource.getRepository(TimeOffBalance);
  
  const bal1 = await balRepo.findOne({ where: { employeeId: 'EMP_A' } });
  const bal2 = await balRepo.findOne({ where: { employeeId: 'EMP_A' } });
  
  bal1.availableBalance = 50;
  await balRepo.save(bal1);
  
  bal2.availableBalance = 60;
  await balRepo.save(bal2);
  
  await app.close();
}
bootstrap();
