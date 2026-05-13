import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, Unique, VersionColumn } from 'typeorm';
import { ObjectType, Field, ID, Float, Int } from '@nestjs/graphql';
import { Employee } from './employee.entity';
import { Location } from './location.entity';

@ObjectType()
@Entity()
@Unique(['employeeId', 'locationId'])
export class TimeOffBalance {
  @Field(() => ID)
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Employee)
  employee: Employee;

  @Column()
  employeeId: string;

  @ManyToOne(() => Location)
  location: Location;

  @Column()
  locationId: string;

  @Field(() => Float)
  @Column('float')
  availableBalance: number;

  @Field(() => Float)
  @Column('float', { default: 0 })
  reservedBalance: number;

  @Field(() => Int)
  @VersionColumn()
  version: number;
}
