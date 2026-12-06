import { Body, Controller, Delete, HttpCode, Param, Post, Put } from '@nestjs/common';
import { setPinRequestSchema, uuidSchema, type SetPinRequest } from '@lubriflow/shared';
import {
  BranchScoped,
  CurrentBranch,
  type WorkingBranch,
} from '../access/branch-scoped.decorator.js';
import { Roles } from '../access/roles.decorator.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { OperatorsService } from './operators.service.js';

const idParam = new ZodValidationPipe(uuidSchema);

@BranchScoped()
@Roles('owner', 'admin')
@Controller('operators')
export class OperatorsController {
  constructor(private readonly operators: OperatorsService) {}

  @Put(':userId/pin')
  @HttpCode(204)
  async setPin(
    @CurrentBranch() wb: WorkingBranch,
    @Param('userId', idParam) userId: string,
    @Body(new ZodValidationPipe(setPinRequestSchema)) body: SetPinRequest,
  ): Promise<void> {
    await this.operators.setPin(wb.branchId, userId, body.pin);
  }

  @Post(':userId/unlock')
  @HttpCode(204)
  async unlock(
    @CurrentBranch() wb: WorkingBranch,
    @Param('userId', idParam) userId: string,
  ): Promise<void> {
    await this.operators.unlock(wb.branchId, userId);
  }

  @Delete(':userId/pin')
  @HttpCode(204)
  async clearPin(
    @CurrentBranch() wb: WorkingBranch,
    @Param('userId', idParam) userId: string,
  ): Promise<void> {
    await this.operators.clearPin(wb.branchId, userId);
  }
}
