# access-control Specification

## Purpose

Defines which roles exist, how they are assigned to users per branch, and how every operation is authorized against the user's role in the branch they are working in.

## Requirements

### Requirement: Fixed role set
The system SHALL support exactly these roles: `owner`, `admin`, `cashier`, `technician` and `washer`. Roles SHALL NOT be user-definable in this version.

#### Scenario: Unknown role is rejected
- **WHEN** an owner tries to assign a role name outside the fixed set
- **THEN** the assignment is rejected with a validation error

### Requirement: Roles are assigned per branch
A user's role SHALL be assigned per branch, and the system SHALL allow a user to hold roles in several branches of the same tenant. The `owner` role SHALL apply to every branch of the tenant, including branches created later.

#### Scenario: Role in one branch only
- **WHEN** a user is a `cashier` in branch X and has no role in branch Y
- **THEN** the user can work in branch X and is denied access to branch Y

#### Scenario: Owner covers new branches
- **WHEN** an owner creates a new branch
- **THEN** the owner can work in that branch without any further assignment

### Requirement: Working branch selection
An authenticated user SHALL select one working branch among the branches where they hold a role. Branch-scoped operations SHALL run in the context of the selected branch.

#### Scenario: User with one branch
- **WHEN** a user holds a role in exactly one active branch and logs in
- **THEN** that branch is selected automatically

#### Scenario: Selecting a branch without a role is denied
- **WHEN** a user tries to select a branch where they hold no role
- **THEN** the selection is rejected as forbidden

### Requirement: Operations are authorized by role
Every protected operation SHALL declare the roles allowed to perform it, and the system SHALL reject the operation as forbidden when the user's role in the working branch is not among them. In this change, managing branches is owner-only, and managing users, role assignments and operator PINs is allowed to `owner` and `admin`.

#### Scenario: Cashier cannot manage users
- **WHEN** a `cashier` attempts to create a user
- **THEN** the request is rejected as forbidden

#### Scenario: Admin manages users of their branch
- **WHEN** an `admin` of branch X creates a user with the `washer` role in branch X
- **THEN** the user is created with that role

### Requirement: No privilege escalation
An `admin` SHALL NOT grant the `owner` or `admin` role, and SHALL NOT assign roles in branches where they are not `admin`. Only an `owner` SHALL grant `owner` or `admin`.

#### Scenario: Admin tries to grant admin
- **WHEN** an `admin` tries to assign the `admin` role to another user
- **THEN** the request is rejected as forbidden

### Requirement: A tenant always keeps an owner
The system SHALL prevent removing the `owner` role from, or deactivating, the last active owner of a tenant.

#### Scenario: Last owner cannot be removed
- **WHEN** the only active owner of a tenant tries to remove their own owner role
- **THEN** the change is rejected with an error explaining a tenant needs at least one owner

### Requirement: Account-less operator roles
Users with only the `technician` or `washer` role SHALL be able to exist without an email or password and SHALL be identified only through operator identification on a shared device.

#### Scenario: Washer created without email
- **WHEN** an admin creates a `washer` with a name and no email
- **THEN** the washer exists, cannot log in with a password, and can be given a PIN
