export interface SignedProLicense {
  readonly payload: string;
  readonly signature: string;
}

export interface ProLicensePayload {
  readonly product: "silent-redact";
  readonly licenseId: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly features: readonly string[];
}
