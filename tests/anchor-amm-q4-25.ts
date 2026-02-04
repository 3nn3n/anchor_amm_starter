import * as anchor from "@coral-xyz/anchor";
import { BN, Program, web3 } from "@coral-xyz/anchor";
import { AnchorAmmQ425 } from "../target/types/anchor_amm_q4_25";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createMint,
  getAccount,
  getAssociatedTokenAddress,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { SYSTEM_PROGRAM_ID } from "@coral-xyz/anchor/dist/cjs/native/system";
import { assert } from "chai";
const { Keypair, PublicKey } = web3;

describe("anchor-amm-q4-25", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const connection = provider.connection;
  const program = anchor.workspace.anchorAmmQ425 as Program<AnchorAmmQ425>;
  // Accounts
  const payer = provider.wallet.payer;

  // Params
  const SEED = new BN(1);
  const FEE = 500;
  const DECIMALS = 6;
  const authority = Keypair.generate();
  const mintX = Keypair.generate();
  const mintY = Keypair.generate();
  const user = Keypair.generate();

  // PDAs
  let configPda: web3.PublicKey;
  let lpMintPda: web3.PublicKey;
  let configBump: number;
  let lpBump: number;

  // ATAs
  let vaultX: web3.PublicKey;
  let vaultY: web3.PublicKey;
  let userX: web3.PublicKey;
  let userY: web3.PublicKey;
  let userLp: web3.PublicKey;

  before(async () => {
    await provider.connection.requestAirdrop(payer.publicKey, 2_000_000_000);
    await provider.connection.requestAirdrop(
      authority.publicKey,
      2_000_000_000,
    );
    await provider.connection.requestAirdrop(user.publicKey, 2_000_000_000);

    await new Promise((resolve) => setTimeout(resolve, 1000));

    [configPda, configBump] = PublicKey.findProgramAddressSync(
      [Buffer.from("config"), new Uint8Array(SEED.toArray("le", 8))],
      program.programId,
    );

    [lpMintPda, lpBump] = PublicKey.findProgramAddressSync(
      [Buffer.from("lp"), configPda.toBytes()],
      program.programId,
    );

    await createMint(
      connection,
      provider.wallet.payer,
      authority.publicKey,
      null,
      DECIMALS,
      mintX,
    );
    await createMint(
      connection,
      provider.wallet.payer,
      authority.publicKey,
      null,
      DECIMALS,
      mintY,
    );

    vaultX = await getAssociatedTokenAddress(mintX.publicKey, configPda, true);
    vaultY = await getAssociatedTokenAddress(mintY.publicKey, configPda, true);

    userX = (
      await getOrCreateAssociatedTokenAccount(
        connection,
        payer,
        mintX.publicKey,
        user.publicKey,
        false,
      )
    ).address;
    userY = (
      await getOrCreateAssociatedTokenAccount(
        connection,
        payer,
        mintY.publicKey,
        user.publicKey,
        false,
      )
    ).address;
    userLp = await getAssociatedTokenAddress(lpMintPda, user.publicKey, false);

    const MINT_AMOUNT = 1000;

    await mintTo(
      connection,
      payer,
      mintX.publicKey,
      userX,
      authority,
      MINT_AMOUNT * 10 ** DECIMALS,
    );
    await mintTo(
      connection,
      payer,
      mintY.publicKey,
      userY,
      authority,
      MINT_AMOUNT * 10 ** DECIMALS,
    );
  });

  describe("Test Initialize", async () => {
    it("Is initialized", async () => {
      await program.methods
        .initialize(SEED, FEE, authority.publicKey)
        .accountsStrict({
          initializer: payer.publicKey,
          mintX: mintX.publicKey,
          mintY: mintY.publicKey,
          mintLp: lpMintPda,
          vaultX,
          vaultY,
          config: configPda,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SYSTEM_PROGRAM_ID,
        })
        .signers([payer])
        .rpc();

      const configAccount = await program.account.config.fetch(configPda);

      assert(configAccount.seed.eq(SEED), "seed should always match");
      assert(
        configAccount.authority.equals(authority.publicKey),
        "authority should always match",
      );
      assert(configAccount.mintX.equals(mintX.publicKey), "mintX should always match");
      assert(configAccount.mintY.equals(mintY.publicKey), "mintY should always match");
      assert(configAccount.fee === FEE, "fee should always match");
      assert(configAccount.locked === false, "locked should always be false");
      assert(
        configAccount.configBump === configBump,
        "configBump should always match",
      );
      assert(configAccount.lpBump === lpBump, "lpBump should always match");
    });
  });

  describe("Test Deposit", async () => {
    it("Can deposit", async () => {
      const amount = new BN(200);
      const maxXamount = new BN(100);
      const maxYamount = new BN(100);

      await program.methods
        .deposit(amount, maxXamount, maxYamount)
        .accountsStrict({
          user: user.publicKey,
          mintX: mintX.publicKey,
          mintY: mintY.publicKey,
          config: configPda,
          mintLp: lpMintPda,
          vaultX,
          vaultY,
          userX,
          userY,
          userLp,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SYSTEM_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .signers([user])
        .rpc();

      const userXPostDeposit = await getAccount(connection, userX);
      const userYPostDeposit = await getAccount(connection, userY);
      const userLpPostDeposit = await getAccount(connection, userLp);

      const vaultXPostDeposit = await getAccount(connection, vaultX);
      const vaultYPostDeposit = await getAccount(connection, vaultY);

      const initialBalance = BigInt(1000 * 10 ** DECIMALS);
      assert(
        userXPostDeposit.amount ===
          initialBalance - BigInt(maxXamount.toNumber()),
        "userX balance should always decrease by maxXamount",
      );
      assert(
        userYPostDeposit.amount ===
          initialBalance - BigInt(maxYamount.toNumber()),
        "userY balance should always decrease by maxYamount",
      );

      assert(
        userLpPostDeposit.amount === BigInt(amount.toNumber()),
        "userLp balance should always equal amount",
      );

      assert(
        vaultXPostDeposit.amount === BigInt(maxXamount.toNumber()),
        "vaultX balance should always equal maxXamount",
      );
      assert(
        vaultYPostDeposit.amount === BigInt(maxYamount.toNumber()),
        "vaultY balance should always equal maxYamount",
      );
    });
  });

  describe("Test Withdraw", async () => {
    it("Can withdraw", async () => {
      const userXPreWithdraw = await getAccount(connection, userX);
      const userYPreWithdraw = await getAccount(connection, userY);
      const userLpPreWithdraw = await getAccount(connection, userLp);
      const vaultXPreWithdraw = await getAccount(connection, vaultX);
      const vaultYPreWithdraw = await getAccount(connection, vaultY);

      const amount = new BN(100);
      const minXamount = new BN(0);
      const minYamount = new BN(0);

      await program.methods
        .withdraw(amount, minXamount, minYamount)
        .accountsStrict({
          user: user.publicKey,
          mintX: mintX.publicKey,
          mintY: mintY.publicKey,
          config: configPda,
          mintLp: lpMintPda,
          vaultX,
          vaultY,
          userX,
          userY,
          userLp,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .signers([user])
        .rpc();

      const userXPostWithdraw = await getAccount(connection, userX);
      const userYPostWithdraw = await getAccount(connection, userY);
      const userLpPostWithdraw = await getAccount(connection, userLp);
      const vaultXPostWithdraw = await getAccount(connection, vaultX);
      const vaultYPostWithdraw = await getAccount(connection, vaultY);

      assert(
        userLpPostWithdraw.amount ===
          userLpPreWithdraw.amount - BigInt(amount.toNumber()),
        "userLp balance should decrease by amount",
      );

      assert(
        userXPostWithdraw.amount > userXPreWithdraw.amount,
        "userX balance should always increase",
      );
      assert(
        userYPostWithdraw.amount > userYPreWithdraw.amount,
        "userY balance should always increase",
      );

      assert(
        vaultXPostWithdraw.amount < vaultXPreWithdraw.amount,
        "vaultX balance should always decrease",
      );
      assert(
        vaultYPostWithdraw.amount < vaultYPreWithdraw.amount,
        "vaultY balance should always decrease",
      );

      const expectedX = vaultXPreWithdraw.amount / BigInt(2);
      const expectedY = vaultYPreWithdraw.amount / BigInt(2);

      assert(
        userXPostWithdraw.amount === userXPreWithdraw.amount + expectedX,
        "userX should always receive proportional amount",
      );
      assert(
        userYPostWithdraw.amount === userYPreWithdraw.amount + expectedY,
        "userY should always receive proportional amount",
      );
    });
  });

  describe("Test Swap", async () => {
    it("Can swap X for Y", async () => {
      const userXPreSwap = await getAccount(connection, userX);
      const userYPreSwap = await getAccount(connection, userY);
      const vaultXPreSwap = await getAccount(connection, vaultX);
      const vaultYPreSwap = await getAccount(connection, vaultY);

      // Swap X for Y
      const isX = true;
      const amount = new BN(10);
      const minOut = new BN(0);

      await program.methods
        .swap(isX, amount, minOut)
        .accountsStrict({
          user: user.publicKey,
          mintX: mintX.publicKey,
          mintY: mintY.publicKey,
          config: configPda,
          mintLp: lpMintPda,
          vaultX,
          vaultY,
          userX,
          userY,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .signers([user])
        .rpc();

      const userXPostSwap = await getAccount(connection, userX);
      const userYPostSwap = await getAccount(connection, userY);
      const vaultXPostSwap = await getAccount(connection, vaultX);
      const vaultYPostSwap = await getAccount(connection, vaultY);

      assert(
        userXPostSwap.amount < userXPreSwap.amount,
        "userX balance should always decrease",
      );

      assert(
        userYPostSwap.amount > userYPreSwap.amount,
        "userY balance should always increase",
      );

      assert(
        vaultXPostSwap.amount > vaultXPreSwap.amount,
        "vaultX balance should always increase",
      );

      assert(
        vaultYPostSwap.amount < vaultYPreSwap.amount,
        "vaultY balance should always decrease",
      );

      assert(
        userXPreSwap.amount - userXPostSwap.amount ===
          BigInt(amount.toNumber()),
        "userX should always decrease by swap amount",
      );
    });

    it("Can swap Y for X", async () => {
      const userXPreSwap = await getAccount(connection, userX);
      const userYPreSwap = await getAccount(connection, userY);
      const vaultXPreSwap = await getAccount(connection, vaultX);
      const vaultYPreSwap = await getAccount(connection, vaultY);

      // Swap Y for X
      const isX = false;
      const amount = new BN(10);
      const minOut = new BN(0);

      await program.methods
        .swap(isX, amount, minOut)
        .accountsStrict({
          user: user.publicKey,
          mintX: mintX.publicKey,
          mintY: mintY.publicKey,
          config: configPda,
          mintLp: lpMintPda,
          vaultX,
          vaultY,
          userX,
          userY,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .signers([user])
        .rpc();

      const userXPostSwap = await getAccount(connection, userX);
      const userYPostSwap = await getAccount(connection, userY);
      const vaultXPostSwap = await getAccount(connection, vaultX);
      const vaultYPostSwap = await getAccount(connection, vaultY);

      assert(
        userYPostSwap.amount < userYPreSwap.amount,
        "userY balance should always decrease",
      );

      assert(
        userXPostSwap.amount > userXPreSwap.amount,
        "userX balance should always increase",
      );

      assert(
        vaultYPostSwap.amount > vaultYPreSwap.amount,
        "vaultY balance should always increase",
      );

      assert(
        vaultXPostSwap.amount < vaultXPreSwap.amount,
        "vaultX balance should always decrease",
      );

      assert(
        userYPreSwap.amount - userYPostSwap.amount ===
          BigInt(amount.toNumber()),
        "userY should always decrease by swap amount",
      );
    });
  });
});