# tenancy Specification

## Purpose

Defines tenants (businesses using LubriFlow, each with its own RUC) and their branches, and guarantees that the data of one tenant is never visible to or modifiable by another tenant.

## Requirements

### Requirement: Tenant creation by platform operator
The system SHALL allow a platform operator to create a tenant with a legal name, a trade name and an 11-digit RUC. Creating a tenant SHALL also create its first branch and its first user with the `owner` role.

#### Scenario: Tenant is created with owner and first branch
- **WHEN** a platform operator creates a tenant with a valid RUC, a first branch name and an owner email
- **THEN** the tenant, its first branch and an owner account for that email exist
- **AND** the owner holds the `owner` role on that branch

#### Scenario: Invalid RUC is rejected
- **WHEN** a platform operator submits a RUC that is not exactly 11 digits
- **THEN** the tenant is not created and a validation error identifies the RUC field

#### Scenario: Duplicate RUC is rejected
- **WHEN** a platform operator creates a tenant with a RUC already used by another tenant
- **THEN** the tenant is not created and a conflict error is returned

### Requirement: Branch management
The system SHALL allow a tenant's `owner` to create, rename and deactivate branches of that tenant. A deactivated branch SHALL remain readable for history but SHALL NOT accept new operations.

#### Scenario: Owner creates a branch
- **WHEN** an owner creates a branch with a name and address
- **THEN** the branch belongs to the owner's tenant and appears in the tenant's branch list

#### Scenario: Deactivated branch rejects new operations
- **WHEN** a user tries to select a deactivated branch as their working branch
- **THEN** the request is rejected with an error stating the branch is inactive

### Requirement: Tenant data isolation
Every tenant-owned record SHALL belong to exactly one tenant. A request made in the context of one tenant SHALL NOT read, list, create, update or delete records of another tenant, even if the request references another tenant's record identifier directly.

#### Scenario: Cross-tenant read by identifier is denied
- **WHEN** a user of tenant A requests a branch of tenant B by its identifier
- **THEN** the system responds as if the record does not exist

#### Scenario: Listing only returns own tenant data
- **WHEN** a user of tenant A lists branches
- **THEN** only branches of tenant A are returned

### Requirement: Isolation enforced at the data layer
Tenant isolation SHALL be enforced by the database itself, independently of application query filters, so that a query missing a tenant filter still cannot return another tenant's rows.

#### Scenario: Query without tenant filter is still isolated
- **WHEN** a database query on a tenant-owned table runs in the context of tenant A without any explicit tenant condition
- **THEN** only rows of tenant A are visible

#### Scenario: Query without tenant context sees nothing
- **WHEN** a query on a tenant-owned table runs under the application role with no tenant context set
- **THEN** no rows are returned and no rows can be written
