/**
 * Storage/encryption adapter interface.
 * No implementation ships with the package: implement it with, for example, an
 * encryption key from an environment variable.
 * Swap to AWS KMS, GCP KMS, or HashiCorp Vault by implementing this interface.
 */
export interface StorageAdapter {
  /** Encrypt a plaintext value */
  encrypt(plaintext: string): Promise<string>;
  /** Decrypt an encrypted value */
  decrypt(ciphertext: string): Promise<string>;
}
