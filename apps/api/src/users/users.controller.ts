import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  assignRoleRequestSchema,
  createUserRequestSchema,
  uuidSchema,
  type AssignRoleRequest,
  type CreateUserRequest,
} from '@lubriflow/shared';
import {
  BranchScoped,
  CurrentBranch,
  type WorkingBranch,
} from '../access/branch-scoped.decorator.js';
import { Roles } from '../access/roles.decorator.js';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { UsersService, type Actor } from './users.service.js';

const idParam = new ZodValidationPipe(uuidSchema);

const actorOf = (auth: AuthUser, wb: WorkingBranch): Actor => ({
  tenantId: auth.tenantId,
  userId: auth.userId,
  branchId: wb.branchId,
  role: wb.role,
});

@BranchScoped()
@Roles('owner', 'admin')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@CurrentUser() auth: AuthUser, @CurrentBranch() wb: WorkingBranch) {
    return this.users.list(actorOf(auth, wb));
  }

  @Post()
  create(
    @CurrentUser() auth: AuthUser,
    @CurrentBranch() wb: WorkingBranch,
    @Body(new ZodValidationPipe(createUserRequestSchema)) body: CreateUserRequest,
  ) {
    return this.users.create(actorOf(auth, wb), body);
  }

  @Post(':id/roles')
  assignRole(
    @CurrentUser() auth: AuthUser,
    @CurrentBranch() wb: WorkingBranch,
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(assignRoleRequestSchema)) body: AssignRoleRequest,
  ) {
    return this.users.assignRole(actorOf(auth, wb), id, body);
  }

  @Delete(':id/roles/:roleId')
  @HttpCode(204)
  async removeRole(
    @CurrentUser() auth: AuthUser,
    @CurrentBranch() wb: WorkingBranch,
    @Param('id', idParam) id: string,
    @Param('roleId', idParam) roleId: string,
  ): Promise<void> {
    await this.users.removeRole(actorOf(auth, wb), id, roleId);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  deactivate(
    @CurrentUser() auth: AuthUser,
    @CurrentBranch() wb: WorkingBranch,
    @Param('id', idParam) id: string,
  ) {
    return this.users.deactivate(actorOf(auth, wb), id);
  }
}
