# operator-identification Specification

## Purpose

Lets operators (washers and technicians) identify themselves with a short PIN on a shared device that is already signed in, so their actions can be attributed to them without each operator holding a personal login session.

## Requirements

### Requirement: Shared device mode
An `owner` or `admin` SHALL be able to switch an authenticated device into shared operator mode for their working branch. In this mode the device SHALL expose only operator-facing actions and SHALL NOT expose the signed-in user's management functions until that user re-enters their password.

#### Scenario: Enabling shared mode
- **WHEN** an admin enables shared operator mode on a tablet
- **THEN** the tablet shows the operator list of that branch and hides management screens

#### Scenario: Leaving shared mode requires password
- **WHEN** someone tries to leave shared operator mode
- **THEN** the system requires the password of an `owner` or `admin` of that branch

### Requirement: Operator PIN management
An `owner` or `admin` SHALL be able to set or reset a 4-digit numeric PIN for any operator with a role in their branch. PINs SHALL be stored only as a hash and SHALL never be displayed after being set.

#### Scenario: Admin sets a PIN
- **WHEN** an admin sets the PIN `4821` for a washer
- **THEN** the washer can identify with that PIN and the PIN is not retrievable afterwards

#### Scenario: Non-numeric or wrong-length PIN is rejected
- **WHEN** an admin submits a PIN that is not exactly 4 digits
- **THEN** the PIN is rejected with a validation error

#### Scenario: Trivial PINs are rejected
- **WHEN** an admin submits a PIN made of one repeated digit or a straight sequence such as `1234`
- **THEN** the PIN is rejected with a validation error

### Requirement: Operator identification by name and PIN
On a device in shared operator mode, an operator SHALL identify by selecting their name and entering their PIN. A successful identification SHALL attribute exactly the next successfully completed action, performed within 60 seconds, to that operator. An action that fails SHALL NOT use up the identification.

#### Scenario: Successful identification
- **WHEN** an operator selects their name and enters the correct PIN
- **THEN** the system confirms the operator and the following action is recorded as performed by that operator

#### Scenario: Identification expires
- **WHEN** an operator identifies successfully but performs no action within 60 seconds
- **THEN** the identification lapses and the operator must enter the PIN again

#### Scenario: Failed action keeps the identification
- **WHEN** an identified operator's action fails and the operator retries within 60 seconds
- **THEN** the retry is attributed to the same operator without entering the PIN again

#### Scenario: Wrong PIN
- **WHEN** an operator enters an incorrect PIN
- **THEN** the identification fails and no action is attributed

### Requirement: PIN lockout
After 5 consecutive failed PIN attempts for the same operator, the system SHALL lock PIN identification for that operator for 15 minutes, or until an `owner` or `admin` unlocks it.

#### Scenario: Operator is locked out
- **WHEN** 5 consecutive wrong PINs are entered for one operator
- **THEN** further PIN attempts for that operator are rejected during the lockout, even with the correct PIN

#### Scenario: Admin unlocks
- **WHEN** an admin unlocks a locked operator
- **THEN** the operator can identify again immediately

### Requirement: Only operators of the branch can identify
PIN identification SHALL only succeed for active users holding a role in the device's working branch.

#### Scenario: Operator from another branch
- **WHEN** an operator with a role only in branch Y tries to identify on a shared device of branch X
- **THEN** the operator does not appear in the list and identification is not possible

#### Scenario: Deactivated operator
- **WHEN** an operator is deactivated
- **THEN** their PIN no longer identifies them on any device
