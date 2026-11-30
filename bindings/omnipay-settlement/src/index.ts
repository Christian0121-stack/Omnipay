import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}


export const networks = {
  testnet: {
    networkPassphrase: "Test SDF Network ; September 2015",
    contractId: "CB6MGNV7JM7HFP6AUBMLQMK42P3MTBKLLRF577ZWKIXG4UIIGEJ3TPAM",
  }
} as const

/**
 * Error codes. Numbers 1-3 are unchanged from v1 (the Relay matches on #2).
 */
export const Errors = {
  1: {message:"InvalidAmount"},
  2: {message:"AlreadyRecorded"},
  3: {message:"SameParty"},
  4: {message:"Paused"},
  5: {message:"OverCap"},
  6: {message:"NotAdmin"},
  7: {message:"NotInitialized"},
  8: {message:"AlreadyInitialized"}
}


/**
 * Public configuration returned by `config()`. A cap of 0 means "no cap".
 */
export interface Config {
  admin: string;
  cap: i128;
  paused: boolean;
}

export type DataKey = {tag: "Admin", values: void} | {tag: "Paused", values: void} | {tag: "Cap", values: void} | {tag: "Settlement", values: readonly [string]};


export interface Settlement {
  amount: i128;
  from: string;
  recorded_at: u64;
  to: string;
  token: string;
}


/**
 * Data payload of the `settled` event (topics: "settled", from, to).
 */
export interface SettledEvent {
  amount: i128;
  request_id: string;
  token: string;
}

export interface Client {
  /**
   * Construct and simulate a get transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get: ({request_id}: {request_id: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Settlement>>>

  /**
   * Construct and simulate a pause transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  pause: ({caller}: {caller: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  config: (options?: MethodOptions) => Promise<AssembledTransaction<Result<Config>>>

  /**
   * Construct and simulate a settle transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Atomic settlement: transfer `amount` of `token` from -> to through the SAC and
   * record the Request ID, all in one transaction.
   */
  settle: ({request_id, from, to, token, amount}: {request_id: string, from: string, to: string, token: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_cap transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Per-transaction cap in stroops. 0 disables the cap.
   */
  set_cap: ({caller, cap}: {caller: string, cap: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a unpause transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  unpause: ({caller}: {caller: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Replace this contract's Wasm in place (same contract ID). Admin only.
   */
  upgrade: ({caller, new_wasm_hash}: {caller: string, new_wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a version transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  version: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a set_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_admin: ({caller, new_admin}: {caller: string, new_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a initialize transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * One-time setup. Sets the admin; starts unpaused with no cap.
   */
  initialize: ({admin}: {admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a is_settled transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  is_settled: ({request_id}: {request_id: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(null, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAAAAAAAAAAADZ2V0AAAAAAEAAAAAAAAACnJlcXVlc3RfaWQAAAAAABAAAAABAAAD6AAAB9AAAAAKU2V0dGxlbWVudAAA",
        "AAAAAAAAAAAAAAAFcGF1c2UAAAAAAAABAAAAAAAAAAZjYWxsZXIAAAAAABMAAAABAAAD6QAAA+0AAAAAAAAAAw==",
        "AAAAAAAAAAAAAAAGY29uZmlnAAAAAAAAAAAAAQAAA+kAAAfQAAAABkNvbmZpZwAAAAAAAw==",
        "AAAAAAAAAH1BdG9taWMgc2V0dGxlbWVudDogdHJhbnNmZXIgYGFtb3VudGAgb2YgYHRva2VuYCBmcm9tIC0+IHRvIHRocm91Z2ggdGhlIFNBQyBhbmQKcmVjb3JkIHRoZSBSZXF1ZXN0IElELCBhbGwgaW4gb25lIHRyYW5zYWN0aW9uLgAAAAAAAAZzZXR0bGUAAAAAAAUAAAAAAAAACnJlcXVlc3RfaWQAAAAAABAAAAAAAAAABGZyb20AAAATAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAA+0AAAAAAAAAAw==",
        "AAAAAAAAADNQZXItdHJhbnNhY3Rpb24gY2FwIGluIHN0cm9vcHMuIDAgZGlzYWJsZXMgdGhlIGNhcC4AAAAAB3NldF9jYXAAAAAAAgAAAAAAAAAGY2FsbGVyAAAAAAATAAAAAAAAAANjYXAAAAAACwAAAAEAAAPpAAAD7QAAAAAAAAAD",
        "AAAAAAAAAAAAAAAHdW5wYXVzZQAAAAABAAAAAAAAAAZjYWxsZXIAAAAAABMAAAABAAAD6QAAA+0AAAAAAAAAAw==",
        "AAAAAAAAAEVSZXBsYWNlIHRoaXMgY29udHJhY3QncyBXYXNtIGluIHBsYWNlIChzYW1lIGNvbnRyYWN0IElEKS4gQWRtaW4gb25seS4AAAAAAAAHdXBncmFkZQAAAAACAAAAAAAAAAZjYWxsZXIAAAAAABMAAAAAAAAADW5ld193YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAEAAAPpAAAD7QAAAAAAAAAD",
        "AAAAAAAAAAAAAAAHdmVyc2lvbgAAAAAAAAAAAQAAAAQ=",
        "AAAABAAAAElFcnJvciBjb2Rlcy4gTnVtYmVycyAxLTMgYXJlIHVuY2hhbmdlZCBmcm9tIHYxICh0aGUgUmVsYXkgbWF0Y2hlcyBvbiAjMikuAAAAAAAAAAAAAAVFcnJvcgAAAAAAAAgAAAAAAAAADUludmFsaWRBbW91bnQAAAAAAAABAAAAAAAAAA9BbHJlYWR5UmVjb3JkZWQAAAAAAgAAAAAAAAAJU2FtZVBhcnR5AAAAAAAAAwAAAAAAAAAGUGF1c2VkAAAAAAAEAAAAAAAAAAdPdmVyQ2FwAAAAAAUAAAAAAAAACE5vdEFkbWluAAAABgAAAAAAAAAOTm90SW5pdGlhbGl6ZWQAAAAAAAcAAAAAAAAAEkFscmVhZHlJbml0aWFsaXplZAAAAAAACA==",
        "AAAAAQAAAEdQdWJsaWMgY29uZmlndXJhdGlvbiByZXR1cm5lZCBieSBgY29uZmlnKClgLiBBIGNhcCBvZiAwIG1lYW5zICJubyBjYXAiLgAAAAAAAAAABkNvbmZpZwAAAAAAAwAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAANjYXAAAAAACwAAAAAAAAAGcGF1c2VkAAAAAAAB",
        "AAAAAAAAAAAAAAAJc2V0X2FkbWluAAAAAAAAAgAAAAAAAAAGY2FsbGVyAAAAAAATAAAAAAAAAAluZXdfYWRtaW4AAAAAAAATAAAAAQAAA+kAAAPtAAAAAAAAAAM=",
        "AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAABAAAAAAAAAAAAAAABUFkbWluAAAAAAAAAAAAAAAAAAAGUGF1c2VkAAAAAAAAAAAAAAAAAANDYXAAAAAAAQAAAAAAAAAKU2V0dGxlbWVudAAAAAAAAQAAABA=",
        "AAAAAAAAADxPbmUtdGltZSBzZXR1cC4gU2V0cyB0aGUgYWRtaW47IHN0YXJ0cyB1bnBhdXNlZCB3aXRoIG5vIGNhcC4AAAAKaW5pdGlhbGl6ZQAAAAAAAQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAA+kAAAPtAAAAAAAAAAM=",
        "AAAAAAAAAAAAAAAKaXNfc2V0dGxlZAAAAAAAAQAAAAAAAAAKcmVxdWVzdF9pZAAAAAAAEAAAAAEAAAAB",
        "AAAAAQAAAAAAAAAAAAAAClNldHRsZW1lbnQAAAAAAAUAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAEZnJvbQAAABMAAAAAAAAAC3JlY29yZGVkX2F0AAAAAAYAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAV0b2tlbgAAAAAAABM=",
        "AAAAAQAAAEJEYXRhIHBheWxvYWQgb2YgdGhlIGBzZXR0bGVkYCBldmVudCAodG9waWNzOiAic2V0dGxlZCIsIGZyb20sIHRvKS4AAAAAAAAAAAAMU2V0dGxlZEV2ZW50AAAAAwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAApyZXF1ZXN0X2lkAAAAAAAQAAAAAAAAAAV0b2tlbgAAAAAAABM=" ]),
      options
    )
  }
  public readonly fromJSON = {
    get: this.txFromJSON<Option<Settlement>>,
        pause: this.txFromJSON<Result<void>>,
        config: this.txFromJSON<Result<Config>>,
        settle: this.txFromJSON<Result<void>>,
        set_cap: this.txFromJSON<Result<void>>,
        unpause: this.txFromJSON<Result<void>>,
        upgrade: this.txFromJSON<Result<void>>,
        version: this.txFromJSON<u32>,
        set_admin: this.txFromJSON<Result<void>>,
        initialize: this.txFromJSON<Result<void>>,
        is_settled: this.txFromJSON<boolean>
  }
}