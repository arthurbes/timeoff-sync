import { Entity, PrimaryColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';

@Entity()
export class IdempotencyRecord {
  @PrimaryColumn()
  idempotencyKey: string;

  @Column({ type: 'varchar', default: 'IN_PROGRESS' }) // 'IN_PROGRESS', 'COMPLETED', 'FAILED'
  status: string;

  @Column({ type: 'text', nullable: true })
  responseBody: string; // JSON stringified

  @Column({ type: 'datetime' })
  lockedAt: Date;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
