import * as anchor from "@coral-xyz/anchor";
import { AnchorError, Program } from "@coral-xyz/anchor";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { InitializationFrontrunning } from "../target/types/initialization_frontrunning";
import { assert } from "chai";

const bpfProgram = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");

describe("initialization-frontrunning", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace
    .InitializationFrontrunning as Program<InitializationFrontrunning>;

  const arbitrarySigner = Keypair.generate();

  before("Prepare", async () => {
    await airdrop(provider.connection, arbitrarySigner.publicKey);
  });

  afterEach(async () => {
    await closeConfigIfNeeded(program);
  });

  it("Initialize Insecure", async () => {
    const globalConfig = getConfigAddress(program.programId);

    // Here we successfully initialize the global config using an
    // arbitrary signer. This should not be allowed, but the
    // initializeInsecure instruction is not preventing it.
    await program.methods
      .initializeInsecure(15)
      .accounts({
        signer: arbitrarySigner.publicKey,
        globalConfig: globalConfig,
        systemProgram: SystemProgram.programId,
      })
      .signers([arbitrarySigner])
      .rpc({ commitment: "confirmed" });
  });

  it("Initialize Secure - wrong Authority", async () => {
    const globalConfig = getConfigAddress(program.programId);
    const programData = getProgramDataAddress(program.programId);

    // Here we use the secure initializeSecure instruction, which requires
    // the signer to be the same as the BPF loader's upgrade authority for
    // the program. The call below correctly fails, because the default
    // wallet provider is the upgrade authority and not arbitrarySigner.
    try {
      await program.methods
        .initializeSecure(15)
        .accounts({
          signer: arbitrarySigner.publicKey,
          globalConfig: globalConfig,
          programData: programData,
          systemProgram: SystemProgram.programId,
        })
        .signers([arbitrarySigner])
        .rpc({ commitment: "confirmed" });
      assert.fail(
        "Expected transaction to fail with a constraint violation, but it succeeded"
      );
    } catch (err: any) {
      assert(err instanceof AnchorError);
      let errAnchor = err as AnchorError;
      assert(errAnchor.error.errorCode.code === "ConstraintRaw");
      assert(errAnchor.error.origin === "signer");
    }
  });

  it("Initialize Secure - correct Authority", async () => {
    const globalConfig: PublicKey = getConfigAddress(program.programId);
    const programData: PublicKey = getProgramDataAddress(program.programId);

    await program.methods
      .initializeSecure(15)
      .accounts({
        signer: provider.wallet.publicKey,
        globalConfig: globalConfig,
        programData: programData,
        systemProgram: SystemProgram.programId,
      })
      .signers([])
      .rpc({ commitment: "confirmed" });
  });
});

async function airdrop(
  connection: any,
  address: any,
  amount = 500_000_000_000
) {
  await connection.confirmTransaction(
    await connection.requestAirdrop(address, amount),
    "confirmed"
  );
}

function getConfigAddress(programId: PublicKey): PublicKey {
  const [config, _] = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    programId
  );
  return config;
}

function getProgramDataAddress(programId: PublicKey): PublicKey {
  const [program_data, _] = PublicKey.findProgramAddressSync(
    [programId.toBuffer()],
    bpfProgram
  );
  return program_data;
}

async function closeConfigIfNeeded(
  program: Program<InitializationFrontrunning>
) {
  const programId = program.programId;
  const globalConfigAddr = getConfigAddress(programId);
  const programDataAddr = getProgramDataAddress(programId);
  const programDeployer = program.provider.publicKey;

  const globalConfig = await program.provider.connection.getAccountInfo(
    globalConfigAddr
  );
  if (globalConfig == null) {
    console.log("No global config to close");
    return;
  }
  await program.methods
    .closeConfig()
    .accounts({
      globalConfig: globalConfigAddr,
      receiver: programDeployer,
      programData: programDataAddr,
    })
    .signers([])
    .rpc({ commitment: "confirmed" });
  console.log("Closed global config");
}
