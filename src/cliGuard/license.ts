import { readFile } from "node:fs/promises";
import { verifyProLicense as verifySharedProLicense, PRO_LICENSE_PUBLIC_KEY } from "../shared/license";
import type { SignedProLicense } from "../shared/licenseTypes";

export { PRO_LICENSE_PUBLIC_KEY };
export type { SignedProLicense };
export const verifyProLicense = verifySharedProLicense;

export async function loadProEntitlement(filePath = process.env.LOCALAPPDATA ? `${process.env.LOCALAPPDATA}\\SilentRedact\\pro-license.json` : ""): Promise<boolean> {
  if (!filePath) return false;
  try { return await verifyProLicense(JSON.parse(await readFile(filePath, "utf8")) as SignedProLicense); }
  catch { return false; }
}
