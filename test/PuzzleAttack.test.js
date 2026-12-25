const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const m = require("../scripts/utils/mempool");

const SOLUTION = "le-mempool-est-public-7f3a9c";
const SALT = ethers.id("salt de test");
const REWARD = ethers.parseEther("5");
const VICTIM_FEES = {
  maxPriorityFeePerGas: ethers.parseUnits("2", "gwei"),
  maxFeePerGas: ethers.parseUnits("100", "gwei"),
  gasLimit: 200000n,
};

function hash(types, values) {
  return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(types, values));
}
const weakCommitment = (solution, salt) => hash(["string", "bytes32"], [solution, salt]);
const secureCommitment = (address, solution, salt) =>
  hash(["address", "string", "bytes32"], [address, solution, salt]);

const getReceipt = (tx) => ethers.provider.getTransactionReceipt(tx.hash);

// Vérifie que les transactions sont dans le même bloc et dans l'ordre donné.
// Dans ethers v6, le champ transactionIndex du reçu s'appelle "index".
async function expectBlockOrder(txs) {
  const receipts = await Promise.all(txs.map(getReceipt));
  receipts.forEach((receipt, position) => {
    expect(receipt.index).to.equal(position);
    expect(receipt.blockNumber).to.equal(receipts[0].blockNumber);
  });
}

async function expectReverted(contract, tx, reason) {
  expect((await getReceipt(tx)).status).to.equal(0);
  expect(await m.getRevertReason(contract, tx.hash)).to.equal(reason);
}

async function deploy(name) {
  const [, victim, bot] = await ethers.getSigners();
  const puzzle = await ethers.deployContract(name, [ethers.id(SOLUTION)], { value: REWARD });
  return { puzzle, victim, bot };
}
async function deployVulnerable() {
  return deploy("PuzzleVulnerable");
}
async function deployWeak() {
  return deploy("PuzzleWeakCommit");
}
async function deploySecure() {
  return deploy("PuzzleSecure");
}

// Le bot lit un appel dans le mempool et renvoie les mêmes arguments avec plus de frais
async function copyPendingCall(bot, puzzle, functionName) {
  const { tx, call } = await m.findPendingCall(bot, puzzle, functionName);
  return puzzle.connect(bot)[functionName](...call.args, m.feesToOutbid(tx));
}

describe("Puzzle - attaques et cas limites", function () {
  // Même si un test échoue, le suivant repart avec l'automine actif
  afterEach(async function () {
    await m.restoreMining();
    expect(await network.provider.send("hardhat_getAutomine")).to.equal(true);
  });

  describe("Attaque front-running", function () {
    it("réussit sur PuzzleVulnerable", async function () {
      const { puzzle, victim, bot } = await loadFixture(deployVulnerable);
      const botBefore = await ethers.provider.getBalance(bot);
      await m.stopMining();

      const victimTx = await puzzle.connect(victim).solve(SOLUTION, VICTIM_FEES);
      const botTx = await copyPendingCall(bot, puzzle, "solve");
      await m.mineBlock();

      await expectBlockOrder([botTx, victimTx]);
      await expectReverted(puzzle, victimTx, "Puzzle deja resolu");
      expect(await puzzle.winner()).to.equal(bot.address);
      const gas = await m.getGasCost(botTx.hash);
      expect(await ethers.provider.getBalance(bot)).to.equal(botBefore + REWARD - gas);
    });

    it("réussit sur PuzzleWeakCommit, en copiant le commit puis le reveal", async function () {
      const { puzzle, victim, bot } = await loadFixture(deployWeak);
      await m.stopMining();

      const victimCommit = await puzzle
        .connect(victim)
        .commit(weakCommitment(SOLUTION, SALT), VICTIM_FEES);
      const botCommit = await copyPendingCall(bot, puzzle, "commit");
      await m.mineBlock();
      await expectBlockOrder([botCommit, victimCommit]);

      const victimReveal = await puzzle.connect(victim).reveal(SOLUTION, SALT, VICTIM_FEES);
      const botReveal = await copyPendingCall(bot, puzzle, "reveal");
      await m.mineBlock();

      await expectBlockOrder([botReveal, victimReveal]);
      await expectReverted(puzzle, victimReveal, "Puzzle deja resolu");
      expect(await puzzle.winner()).to.equal(bot.address);
    });

    it("échoue sur PuzzleSecure, même quand le bot passe avant", async function () {
      const { puzzle, victim, bot } = await loadFixture(deploySecure);
      await m.stopMining();

      const commitment = secureCommitment(victim.address, SOLUTION, SALT);
      const victimCommit = await puzzle.connect(victim).commit(commitment, VICTIM_FEES);
      const botCommit = await copyPendingCall(bot, puzzle, "commit");
      await m.mineBlock();
      await expectBlockOrder([botCommit, victimCommit]);

      const victimReveal = await puzzle.connect(victim).reveal(SOLUTION, SALT, VICTIM_FEES);
      const botReveal = await copyPendingCall(bot, puzzle, "reveal");
      await m.mineBlock();

      await expectBlockOrder([botReveal, victimReveal]);
      await expectReverted(puzzle, botReveal, "Commit invalide");
      expect((await getReceipt(victimReveal)).status).to.equal(1);
      expect(await puzzle.winner()).to.equal(victim.address);
    });

    it("échoue sur PuzzleSecure avec un commit et un reveal du bot dans le même bloc", async function () {
      const { puzzle, victim, bot } = await loadFixture(deploySecure);
      await puzzle.connect(victim).commit(secureCommitment(victim.address, SOLUTION, SALT));
      await m.stopMining();

      const victimReveal = await puzzle.connect(victim).reveal(SOLUTION, SALT, VICTIM_FEES);
      const { tx, call } = await m.findPendingCall(bot, puzzle, "reveal");
      const fees = m.feesToOutbid(tx);
      const botCommit = await puzzle
        .connect(bot)
        .commit(secureCommitment(bot.address, call.args[0], call.args[1]), fees);
      const botReveal = await puzzle.connect(bot).reveal(call.args[0], call.args[1], fees);
      await m.mineBlock();

      await expectBlockOrder([botCommit, botReveal, victimReveal]);
      await expectReverted(puzzle, botReveal, "Reveal trop tot");
      expect(await puzzle.winner()).to.equal(victim.address);
    });

    it("LIMITE : réussit sur PuzzleSecure si le reveal de la victime reste bloqué", async function () {
      const { puzzle, victim, bot } = await loadFixture(deploySecure);
      await puzzle.connect(victim).commit(secureCommitment(victim.address, SOLUTION, SALT));
      await m.stopMining();

      // Frais de base à 50 gwei : avec 3 gwei au maximum, la victime n'est pas incluse
      const baseFee = ethers.toQuantity(ethers.parseUnits("50", "gwei"));
      await network.provider.send("hardhat_setNextBlockBaseFeePerGas", [baseFee]);
      const victimReveal = await puzzle.connect(victim).reveal(SOLUTION, SALT, {
        ...VICTIM_FEES,
        maxFeePerGas: ethers.parseUnits("3", "gwei"),
      });
      const { call } = await m.findPendingCall(bot, puzzle, "reveal");
      const fees = { ...VICTIM_FEES, maxFeePerGas: ethers.parseUnits("200", "gwei") };

      await puzzle
        .connect(bot)
        .commit(secureCommitment(bot.address, call.args[0], call.args[1]), fees);
      await m.mineBlock();
      expect(await getReceipt(victimReveal)).to.equal(null);

      await puzzle.connect(bot).reveal(call.args[0], call.args[1], fees);
      await m.mineBlock();
      expect(await puzzle.winner()).to.equal(bot.address);
    });
  });

  // Les deux commit-reveal ont les mêmes règles ; seul le contenu du hash change
  const versions = [
    { name: "PuzzleWeakCommit", fixture: deployWeak, makeHash: (_, s, t) => weakCommitment(s, t) },
    { name: "PuzzleSecure", fixture: deploySecure, makeHash: secureCommitment },
  ];
  for (const { name, fixture, makeHash } of versions) {
    describe(`${name} - fonctionnement et cas limites`, function () {
      it("paie la récompense après un commit puis un reveal", async function () {
        const { puzzle, victim } = await loadFixture(fixture);
        const commitment = makeHash(victim.address, SOLUTION, SALT);
        await expect(puzzle.connect(victim).commit(commitment))
          .to.emit(puzzle, "Committed")
          .withArgs(victim.address, commitment);
        await expect(puzzle.connect(victim).reveal(SOLUTION, SALT)).to.changeEtherBalances(
          [puzzle, victim],
          [-REWARD, REWARD]
        );
        expect(await puzzle.winner()).to.equal(victim.address);
      });

      it("refuse un reveal trop tôt, dans le même bloc que le commit", async function () {
        const { puzzle, victim } = await loadFixture(fixture);
        await m.stopMining();
        const commitTx = await puzzle
          .connect(victim)
          .commit(makeHash(victim.address, SOLUTION, SALT), VICTIM_FEES);
        const revealTx = await puzzle.connect(victim).reveal(SOLUTION, SALT, VICTIM_FEES);
        await m.mineBlock();

        await expectBlockOrder([commitTx, revealTx]);
        await expectReverted(puzzle, revealTx, "Reveal trop tot");
        expect(await puzzle.solved()).to.equal(false);
      });

      it("refuse un mauvais salt", async function () {
        const { puzzle, victim } = await loadFixture(fixture);
        await puzzle.connect(victim).commit(makeHash(victim.address, SOLUTION, SALT));
        await expect(
          puzzle.connect(victim).reveal(SOLUTION, ethers.id("autre salt"))
        ).to.be.revertedWith("Commit invalide");
      });

      it("refuse un reveal sans commit", async function () {
        const { puzzle, victim } = await loadFixture(fixture);
        await expect(puzzle.connect(victim).reveal(SOLUTION, SALT)).to.be.revertedWith(
          "Commit invalide"
        );
      });

      it("refuse une mauvaise solution", async function () {
        const { puzzle, victim } = await loadFixture(fixture);
        await puzzle.connect(victim).commit(makeHash(victim.address, "faux", SALT));
        await expect(puzzle.connect(victim).reveal("faux", SALT)).to.be.revertedWith(
          "Mauvaise solution"
        );
      });

      it("refuse une double réclamation, et tout nouveau commit", async function () {
        const { puzzle, victim, bot } = await loadFixture(fixture);
        await puzzle.connect(victim).commit(makeHash(victim.address, SOLUTION, SALT));
        await puzzle.connect(bot).commit(makeHash(bot.address, SOLUTION, SALT));
        await puzzle.connect(victim).reveal(SOLUTION, SALT);

        for (const user of [victim, bot]) {
          await expect(puzzle.connect(user).reveal(SOLUTION, SALT)).to.be.revertedWith(
            "Puzzle deja resolu"
          );
        }
        await expect(puzzle.connect(bot).commit(SALT)).to.be.revertedWith("Puzzle deja resolu");
        expect(await ethers.provider.getBalance(puzzle)).to.equal(0);
      });

      it("refuse un déploiement avec une récompense nulle", async function () {
        const factory = await ethers.getContractFactory(name);
        await expect(factory.deploy(ethers.id(SOLUTION))).to.be.revertedWith(
          "Recompense requise"
        );
      });
    });
  }
});
