import { Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';

// @node-rs/argon2 defaults to argon2id; with OWASP-recommended minimum parameters (19 MiB, t=2, p=1).
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

@Injectable()
export class PasswordHasher {
  /** Valid hash of a random value, used to spend a verify when the email is unknown. */
  private readonly dummyHash: Promise<string> = hash(
    `dummy-${Math.random()}-${Date.now()}`,
    OPTIONS,
  );

  hash(password: string): Promise<string> {
    return hash(password, OPTIONS);
  }

  async verify(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await verify(passwordHash, password);
    } catch {
      return false;
    }
  }

  /** Burns the same work as a real verify (timing equalization for unknown emails). */
  async verifyDummy(password: string): Promise<void> {
    await this.verify(await this.dummyHash, password);
  }
}
