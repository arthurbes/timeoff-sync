import { Resolver, Query, Mutation, Args, ObjectType, Field } from '@nestjs/graphql';
import { TimeoffService } from '../services/timeoff.service';
import { TimeOffRequest } from '../entities/timeoff-request.entity';
import { TimeOffBalance } from '../entities/timeoff-balance.entity';
import { IdempotencyService } from '../services/idempotency.service';

@ObjectType()
export class EmployeeDashboard {
  @Field()
  employeeId: string;

  @Field()
  locationId: string;

  @Field(() => TimeOffBalance)
  balances: TimeOffBalance;

  @Field(() => [TimeOffRequest])
  history: TimeOffRequest[];
}

@Resolver()
export class TimeoffResolver {
  constructor(
    private readonly timeoffService: TimeoffService,
    private readonly idempotencyService: IdempotencyService,
  ) {}

  @Query(() => EmployeeDashboard)
  async getEmployeeDashboard(
    @Args('employeeId') employeeId: string,
    @Args('locationId') locationId: string,
  ): Promise<EmployeeDashboard> {
    return this.timeoffService.getEmployeeDashboard(employeeId, locationId);
  }

  @Mutation(() => TimeOffRequest)
  async requestTimeOff(
    @Args('employeeId') employeeId: string,
    @Args('locationId') locationId: string,
    @Args('days') days: number,
    @Args('idempotencyKey') idempotencyKey: string,
  ): Promise<TimeOffRequest> {
    return this.idempotencyService.executeWithIdempotency(idempotencyKey, async () => {
      return this.timeoffService.requestTimeOff(employeeId, locationId, days);
    });
  }

  @Mutation(() => TimeOffRequest)
  async reviewTimeOffRequest(
    @Args('requestId') requestId: string,
    @Args('managerId') managerId: string,
    @Args('status') status: string,
    @Args('idempotencyKey') idempotencyKey: string,
  ): Promise<TimeOffRequest> {
    return this.idempotencyService.executeWithIdempotency(idempotencyKey, async () => {
      return this.timeoffService.reviewTimeOffRequest(requestId, managerId, status);
    });
  }
}
