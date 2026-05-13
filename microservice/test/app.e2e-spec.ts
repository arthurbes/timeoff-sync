import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { AppModule } from './../src/app.module';
import { TimeOffBalance } from '../src/timeoff/entities/timeoff-balance.entity';
import { TimeOffRequest } from '../src/timeoff/entities/timeoff-request.entity';
import { IdempotencyRecord } from '../src/timeoff/entities/idempotency-record.entity';
import { DataSource } from 'typeorm';
import { HcmService } from '../src/timeoff/services/hcm.service';

describe('TimeOffSync Microservice (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let hcmService: HcmService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(HcmService)
      .useValue({
        syncTimeOffRequest: jest.fn().mockImplementation(async (empId, locId, days) => {
          if (locId === 'LOC_Z') return false; // Fail conditionally based on dimension LOC_Z
          return true;
        }),
      })
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    
    dataSource = app.get(DataSource);
    hcmService = app.get(HcmService);
  });

  afterAll(async () => {
    await app.close();
  });

  const gqlRequest = (query: string, variables = {}) => {
    return request(app.getHttpServer())
      .post('/graphql')
      .send({ query, variables });
  };

  it('1. The Happy Path (EMP_A)', async () => {
    // Request Time Off
    const requestRes = await gqlRequest(`
      mutation RequestTimeOff($emp: String!, $loc: String!, $days: Float!, $idempotencyKey: String!) {
        requestTimeOff(employeeId: $emp, locationId: $loc, days: $days, idempotencyKey: $idempotencyKey) {
          id
          status
        }
      }`, { emp: 'EMP_A', loc: 'LOC_X', days: 2, idempotencyKey: 'key-1' }
    );
    expect(requestRes.body.data.requestTimeOff.status).toBe('PENDING_MANAGER_APPROVAL');
    const reqId = requestRes.body.data.requestTimeOff.id;

    // Check balances
    const bal1 = await dataSource.getRepository(TimeOffBalance).findOne({ where: { employeeId: 'EMP_A' } });
    expect(bal1.availableBalance).toBe(13); // 15 - 2
    expect(bal1.reservedBalance).toBe(2);

    // Manager Approves
    await gqlRequest(`
      mutation Review($reqId: String!, $manager: String!, $status: String!, $idempotencyKey: String!) {
        reviewTimeOffRequest(requestId: $reqId, managerId: $manager, status: $status, idempotencyKey: $idempotencyKey) {
          id
          status
        }
      }`, { reqId, manager: 'MGR_1', status: 'APPROVE', idempotencyKey: 'key-2' }
    );
    
    // Wait for async saga
    await new Promise(res => setTimeout(res, 50));

    const finalReq = await dataSource.getRepository(TimeOffRequest).findOne({ where: { id: reqId } });
    expect(finalReq.status).toBe('SYNCED_WITH_HCM');

    const bal2 = await dataSource.getRepository(TimeOffBalance).findOne({ where: { employeeId: 'EMP_A' } });
    expect(bal2.availableBalance).toBe(13);
    expect(bal2.reservedBalance).toBe(0);
  });

  it('2. The Local Rejection (EMP_B)', async () => {
    // EMP_B has 0 balance
    const requestRes = await gqlRequest(`
      mutation RequestTimeOff($emp: String!, $loc: String!, $days: Float!, $idempotencyKey: String!) {
        requestTimeOff(employeeId: $emp, locationId: $loc, days: $days, idempotencyKey: $idempotencyKey) {
          id
          status
        }
      }`, { emp: 'EMP_B', loc: 'LOC_Y', days: 1, idempotencyKey: 'key-3' }
    );
    expect(requestRes.body.errors[0].message).toContain('Insufficient available balance');
    
    expect(hcmService.syncTimeOffRequest).not.toHaveBeenCalledWith('EMP_B', expect.any(String), expect.any(Number));
  });

  it('3. The Saga Compensation / Rollback (EMP_C at LOC_Z)', async () => {
    // Request Time Off
    const requestRes = await gqlRequest(`
      mutation RequestTimeOff($emp: String!, $loc: String!, $days: Float!, $idempotencyKey: String!) {
        requestTimeOff(employeeId: $emp, locationId: $loc, days: $days, idempotencyKey: $idempotencyKey) {
          id
          status
        }
      }`, { emp: 'EMP_C', loc: 'LOC_Z', days: 5, idempotencyKey: 'key-4' }
    );
    const reqId = requestRes.body.data.requestTimeOff.id;

    // Check balances
    const bal1 = await dataSource.getRepository(TimeOffBalance).findOne({ where: { employeeId: 'EMP_C' } });
    expect(bal1.availableBalance).toBe(5); // 10 - 5
    expect(bal1.reservedBalance).toBe(5);

    // Manager Approves
    await gqlRequest(`
      mutation Review($reqId: String!, $manager: String!, $status: String!, $idempotencyKey: String!) {
        reviewTimeOffRequest(requestId: $reqId, managerId: $manager, status: $status, idempotencyKey: $idempotencyKey) {
          id
          status
        }
      }`, { reqId, manager: 'MGR_1', status: 'APPROVE', idempotencyKey: 'key-5' }
    );
    
    // Wait for async saga
    await new Promise(res => setTimeout(res, 50));

    const finalReq = await dataSource.getRepository(TimeOffRequest).findOne({ where: { id: reqId } });
    expect(finalReq.status).toBe('FAILED_HCM_REJECTION');

    // Refunded
    const bal2 = await dataSource.getRepository(TimeOffBalance).findOne({ where: { employeeId: 'EMP_C' } });
    expect(bal2.availableBalance).toBe(10);
    expect(bal2.reservedBalance).toBe(0);
  });

  it('4. The Stateful Idempotency Test', async () => {
    const payload = {
      employeeId: 'EMP_D',
      locationId: 'LOC_X',
      newAvailableBalance: 100,
      idempotencyKey: 'webhook-idem-1'
    };

    const res1 = await request(app.getHttpServer())
      .post('/api/internal/hcm/webhook/realtime')
      .send(payload);
    expect(res1.status).toBe(201); // NestJS defaults POST to 201

    const res2 = await request(app.getHttpServer())
      .post('/api/internal/hcm/webhook/realtime')
      .send(payload);
    expect(res2.status).toBe(201);

    const idempotencyRecord = await dataSource.getRepository(IdempotencyRecord).findOne({ where: { idempotencyKey: 'webhook-idem-1' } });
    expect(idempotencyRecord.status).toBe('COMPLETED');
  });

  it('5. Optimistic Locking / Concurrency', async () => {
    const balRepo = dataSource.getRepository(TimeOffBalance);
    
    const bal1 = await balRepo.findOne({ where: { employeeId: 'EMP_A' } });
    const bal2 = await balRepo.findOne({ where: { employeeId: 'EMP_A' } });

    bal1.availableBalance = 50;
    await balRepo.save(bal1);

    try {
      await balRepo.findOne({
        where: { employeeId: 'EMP_A' },
        lock: { mode: 'optimistic', version: bal2.version }
      });
      throw new Error('Should have thrown OptimisticLockVersionMismatchError');
    } catch (e) {
      if (e.message === 'Should have thrown OptimisticLockVersionMismatchError') throw e;
      expect(e.name).toBe('OptimisticLockVersionMismatchError');
    }
  });
});
