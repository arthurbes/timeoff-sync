import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

@Injectable()
export class HcmService {
  private readonly logger = new Logger(HcmService.name);
  private readonly hcmUrl = process.env.HCM_API_URL || 'http://localhost:4000';

  constructor(private readonly httpService: HttpService) {}

  async syncTimeOffRequest(employeeId: string, locationId: string, days: number): Promise<boolean> {
    try {
      this.logger.log(`Syncing request to HCM: ${employeeId}, ${locationId}, ${days}`);
      const response = await firstValueFrom(
        this.httpService.post(`${this.hcmUrl}/hcm/time-off`, {
          employeeId,
          locationId,
          days,
        }),
      );
      return response.status === 200;
    } catch (error) {
      this.logger.error(`HCM Sync failed: ${error.message}`);
      return false;
    }
  }
}
