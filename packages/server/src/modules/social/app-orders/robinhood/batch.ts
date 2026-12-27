import { randomBytes } from "node:crypto";
import { AbiCoder, Interface, keccak256, recoverAddress, TypedDataEncoder, verifyAuthorization, ZeroHash, zeroPadValue } from "ethers";

/**
 * One approval for a whole trade. The wallet runs Uniswap's Calibur (EIP-7702, version 1.1.0, not upgradeable), which
 * lets one address, Blast's fee payer, run exactly the signed calls: all of them or none, once, and before the deadline.
 * The chain holds it to that, so sending again can't trade twice.
 */
export const ROBINHOOD_CHAIN_ID = 4663;
export const ACCOUNT_CONTRACT = "0x000000005c84f8fd50b21cac312528a64437030e";

export type BatchCall = Readonly<{ to: string; value: string; data: string }>;
export type Batch = Readonly<{
  wallet: string;
  calls: readonly BatchCall[];
  /** Decimal text: a random key in the upper 192 bits, 0 below. Used once, and never in line behind another order. */
  nonce: string;
  executor: string;
  /** Seconds on the chain's clock. */
  deadline: number;
}>;

const field = (name: string, type: string) => ({ name, type });
const TYPES = {
  SignedBatchedCall: [field("batchedCall", "BatchedCall"), field("nonce", "uint256"), field("keyHash", "bytes32"), field("executor", "address"), field("deadline", "uint256")],
  BatchedCall: [field("calls", "Call[]"), field("revertOnFailure", "bool")],
  Call: [field("to", "address"), field("value", "uint256"), field("data", "bytes")],
};
const DOMAIN_TYPE = [field("name", "string"), field("version", "string"), field("chainId", "uint256"), field("verifyingContract", "address"), field("salt", "bytes32")];

const account = new Interface([
  "function execute(((( address to, uint256 value, bytes data)[] calls, bool revertOnFailure) batchedCall, uint256 nonce, bytes32 keyHash, address executor, uint256 deadline) signed, bytes wrappedSignature) payable",
]);

const domainOf = (batch: Batch) => ({
  name: "Calibur", version: "1.0.0", chainId: ROBINHOOD_CHAIN_ID, verifyingContract: batch.wallet, salt: zeroPadValue(ACCOUNT_CONTRACT, 32),
});
const messageOf = ({ calls, nonce, executor, deadline }: Batch) => ({
  batchedCall: { calls: calls.map(({ to, value, data }) => ({ to, value, data })), revertOnFailure: true },
  nonce, keyHash: ZeroHash, executor, deadline: String(deadline),
});

export const freshNonce = () => String(BigInt("0x" + randomBytes(24).toString("hex")) << 64n);

/** The exact Privy body for the approval. The phone builds it itself from the calls and compares. */
export const approvalRequest = (batch: Batch) => ({
  method: "eth_signTypedData_v4",
  params: { typed_data: { domain: domainOf(batch), types: { EIP712Domain: DOMAIN_TYPE, ...TYPES }, primary_type: "SignedBatchedCall", message: messageOf(batch) } },
}) as const;

/** The exact Privy body that lets the wallet run the account contract, on this chain only. Needed once per wallet. */
export const setupRequest = (walletNonce: number) => ({
  method: "eth_sign7702Authorization",
  params: { chain_id: ROBINHOOD_CHAIN_ID, contract: ACCOUNT_CONTRACT, nonce: walletNonce },
}) as const;

export function signedBy(batch: Batch, signature: string): boolean {
  try {
    return recoverAddress(TypedDataEncoder.hash(domainOf(batch), TYPES, messageOf(batch)), signature).toLowerCase() === batch.wallet;
  } catch {
    return false;
  }
}

export type SetupSignature = Readonly<{ nonce: number; r: string; s: string; yParity: 0 | 1 }>;

export function setupSignedBy(wallet: string, { nonce, ...signature }: SetupSignature): boolean {
  try {
    return verifyAuthorization({ address: ACCOUNT_CONTRACT, chainId: ROBINHOOD_CHAIN_ID, nonce }, signature).toLowerCase() === wallet;
  } catch {
    return false;
  }
}

export const executeData = (batch: Batch, signature: string) =>
  account.encodeFunctionData("execute", [messageOf(batch), AbiCoder.defaultAbiCoder().encode(["bytes", "bytes"], [signature, "0x"])]).toLowerCase();

/** The nonce that a transaction to the wallet runs, or null for anything else. */
export function executedNonce(data: string): string | null {
  try {
    return String(account.decodeFunctionData("execute", data)[0].nonce);
  } catch {
    return null;
  }
}

// `nonceSequenceNumber` in the contract's own storage (ERC-7201 `Uniswap.Calibur.1.0.0`, fifth field). Read there and not
// through a call, so the answer holds even if the person leaves the contract later.
const NONCES_SLOT = 0x3b86514c5c56b21f08d8e56ab090292e07c2483b3e667a2a45849dcb71368604n;
export const nonceSlot = (nonce: string) =>
  keccak256(AbiCoder.defaultAbiCoder().encode(["uint256", "uint256"], [BigInt(nonce) >> 64n, NONCES_SLOT]));

export const delegationCode = `0xef0100${ACCOUNT_CONTRACT.slice(2)}`;
