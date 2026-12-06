# user-auth Specification

## Purpose

Lets people who manage or operate a business (owners, admins, cashiers) sign in to LubriFlow with an email and password, and governs the lifecycle of their sessions.

## Requirements

### Requirement: Email and password login
The system SHALL authenticate a user by email and password. On success it SHALL issue a short-lived access token and a refresh token. Passwords SHALL be stored only as a salted, slow hash, never in plain text.

#### Scenario: Valid credentials
- **WHEN** an active user submits their correct email and password
- **THEN** the system returns an access token and a refresh token

#### Scenario: Wrong credentials give a generic error
- **WHEN** a login is attempted with an unknown email or a wrong password
- **THEN** the system rejects it with the same generic error in both cases, without revealing which part was wrong

#### Scenario: Deactivated user cannot log in
- **WHEN** a deactivated user submits correct credentials
- **THEN** the login is rejected

### Requirement: Login throttling
The system SHALL limit repeated failed login attempts for the same email and from the same client address to slow down password guessing.

#### Scenario: Too many failures are throttled
- **WHEN** more than 5 failed login attempts for one email occur within 15 minutes
- **THEN** further attempts for that email are rejected with a rate-limit error until the window passes

### Requirement: Access token expiry
Access tokens SHALL expire after at most 15 minutes. A request with an expired, malformed or missing access token to a protected endpoint SHALL be rejected as unauthenticated.

#### Scenario: Expired access token
- **WHEN** a client calls a protected endpoint with an expired access token
- **THEN** the request is rejected as unauthenticated

### Requirement: Refresh token rotation
The system SHALL exchange a valid refresh token for a new access token and a new refresh token, invalidating the used refresh token. Reuse of an already-used refresh token SHALL revoke the whole session it belongs to.

#### Scenario: Successful refresh
- **WHEN** a client presents a valid, unused refresh token
- **THEN** it receives a new access token and a new refresh token, and the old refresh token stops working

#### Scenario: Refresh token reuse revokes the session
- **WHEN** a refresh token that was already exchanged is presented again
- **THEN** the request is rejected and every refresh token of that session is revoked

### Requirement: Logout
The system SHALL let a user end their current session, after which its refresh token SHALL no longer be accepted.

#### Scenario: Refresh after logout fails
- **WHEN** a user logs out and the client later presents that session's refresh token
- **THEN** the refresh is rejected

### Requirement: Session revocation on deactivation
When a user is deactivated, all of that user's sessions SHALL be revoked so no new access tokens can be obtained.

#### Scenario: Deactivated user loses sessions
- **WHEN** an owner deactivates a user who has an active session
- **THEN** that user's next refresh attempt is rejected

### Requirement: User belongs to one tenant
Each user account SHALL belong to exactly one tenant, and an authenticated session SHALL carry that tenant as its tenant context for every request.

#### Scenario: Session carries tenant context
- **WHEN** a user of tenant A makes an authenticated request
- **THEN** the request is processed in the context of tenant A only
