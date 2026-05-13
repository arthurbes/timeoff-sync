import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, CreateDateColumn } from 'typeorm';
import { ObjectType, Field, ID, Float } from '@nestjs/graphql';
import { Employee } from './employee.entity';
import { Location } from './location.entity';

@ObjectType()
@Entity()
export class TimeOffRequest {
  @Field(() => ID)
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ManyToOne(() => Employee)
  employee: Employee;

  @Field()
  @Column()
  employeeId: string;

  @ManyToOne(() => Location)
  location: Location;

  @Field()
  @Column()
  locationId: string;

  @Field(() => Float)
  @Column('float')
  days: number;

  @Field()
  @Column()
  status: string;

  @Field()
  @CreateDateColumn()
  createdAt: Date;
}
