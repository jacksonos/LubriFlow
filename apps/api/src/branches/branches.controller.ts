import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  createBranchRequestSchema,
  renameBranchRequestSchema,
  uuidSchema,
  type Branch,
  type CreateBranchRequest,
  type RenameBranchRequest,
} from '@lubriflow/shared';
import { Roles } from '../access/roles.decorator.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { BranchesService } from './branches.service.js';

const idPipe = new ZodValidationPipe(uuidSchema);

/** Tenant-level branch management: owner-only and NOT branch-scoped. */
@Controller('branches')
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @Roles('owner')
  @Get()
  list(): Promise<Branch[]> {
    return this.branches.list();
  }

  @Roles('owner')
  @Get(':id')
  get(@Param('id', idPipe) id: string): Promise<Branch> {
    return this.branches.get(id);
  }

  @Roles('owner')
  @Post()
  create(
    @Body(new ZodValidationPipe(createBranchRequestSchema)) body: CreateBranchRequest,
  ): Promise<Branch> {
    return this.branches.create(body);
  }

  @Roles('owner')
  @Patch(':id')
  rename(
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(renameBranchRequestSchema)) body: RenameBranchRequest,
  ): Promise<Branch> {
    return this.branches.rename(id, body);
  }

  @Roles('owner')
  @Post(':id/deactivate')
  @HttpCode(200)
  deactivate(@Param('id', idPipe) id: string): Promise<Branch> {
    return this.branches.deactivate(id);
  }
}
