/** A Solana address: 32 bytes in base58, so 32 to 44 characters and never 0, O, I or l. */
export const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** "FHTz…eNGfp": enough to recognise an address without printing all of it. */
export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}
