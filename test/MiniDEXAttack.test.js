const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const m = require("../scripts/utils/mempool");
const { findBestAmount } = require("../scripts/utils/sandwich");

const eth = ethers.parseEther; // le jeton a aussi 18 décimales
const ETH_RESERVE = eth("100");
const TOKEN_RESERVE = eth("100000");
const VICTIM_AMOUNT = eth("10");
const BOT_MAX_AMOUNT = eth("20");
const VICTIM_FEES = {
  maxPriorityFeePerGas: ethers.parseUnits("2", "gwei"),
  maxFeePerGas: ethers.parseUnits("100", "gwei"),
  gasLimit: 200000n,
};

// DEX avec 100 ETH et 100 000 jetons. Les approve sont faits à l'avance.
async function deploy(name) {
  const [owner, victim, bot] = await ethers.getSigners();
  const token = await ethers.deployContract("MockToken");
  const dex = await ethers.deployContract(name, [await token.getAddress()]);
  await token.mint(owner.address, TOKEN_RESERVE * 2n);
  await token.approve(dex, ethers.MaxUint256);
  // La version sécurisée demande aussi un minimum de jetons et une deadline
  const limits = name === "MiniDEXSecure" ? [TOKEN_RESERVE, await inFiveMinutes()] : [];
  await dex.addLiquidity(TOKEN_RESERVE, ...limits, { value: ETH_RESERVE });
  await token.connect(bot).approve(dex, ethers.MaxUint256);
  return { token, dex, owner, victim, bot };
}
async function deployVulnerable() {
  return deploy("MiniDEXVulnerable");
}
async function deploySecure() {
  return deploy("MiniDEXSecure");
}

const inFiveMinutes = async () => (await time.latest()) + 300;

// Calcul hors chaîne du minimum accepté. 100 points de base = 1 %.
function withSlippage(expected, basisPoints) {
  return (expected * (10000n - basisPoints)) / 10000n;
}

// Sandwich complet dans un seul bloc.
// slippage : tolérance de la victime en points de base, ou null pour le DEX vulnérable.
// adaptive : le bot réduit son achat pour respecter le minAmountOut lu dans le mempool.
async function sandwich({ token, dex, victim, bot }, { slippage, adaptive }) {
  const expected = await dex.getAmountOut(VICTIM_AMOUNT, ETH_RESERVE, TOKEN_RESERVE);
  const isSecure = slippage !== null;
  const deadline = await inFiveMinutes();
  const victimArgs = isSecure ? [withSlippage(expected, slippage), deadline] : [];
  const botArgs = isSecure ? [1, deadline] : [];
  const botBefore = await ethers.provider.getBalance(bot);
  await m.stopMining();

  // La victime envoie sa transaction en premier
  const victimTx = await dex
    .connect(victim)
    .swapEthForToken(...victimArgs, { ...VICTIM_FEES, value: VICTIM_AMOUNT });

  // Le bot lit le mempool, puis envoie son achat et sa revente
  const { tx, call } = await m.findPendingCall(bot, dex, "swapEthForToken");
  const botAmount = adaptive
    ? await findBestAmount(dex, BigInt(tx.value), call.args[0], BOT_MAX_AMOUNT)
    : BOT_MAX_AMOUNT;
  const botTokens = await dex.getAmountOut(botAmount, ETH_RESERVE, TOKEN_RESERVE);
  const nonce = await ethers.provider.getTransactionCount(bot.address, "pending");
  const fees = m.feesToOutbid(tx);
  const buyTx = await dex
    .connect(bot)
    .swapEthForToken(...botArgs, { ...fees, value: botAmount, nonce });
  const sellTx = await dex.connect(bot).swapTokenForEth(botTokens, ...botArgs, {
    ...fees,
    maxPriorityFeePerGas: m.getPriority(tx) / 2n,
    nonce: nonce + 1,
  });
  await m.mineBlock();

  // Ordre attendu : achat du bot, victime, revente du bot.
  // Dans ethers v6, le champ transactionIndex du reçu s'appelle "index".
  const receipts = [];
  for (const { hash } of [buyTx, victimTx, sellTx]) {
    receipts.push(await ethers.provider.getTransactionReceipt(hash));
  }
  expect(receipts.map((receipt) => receipt.index)).to.deep.equal([0, 1, 2]);
  expect(new Set(receipts.map((receipt) => receipt.blockNumber)).size).to.equal(1);
  expect(receipts[0].status).to.equal(1);
  expect(receipts[2].status).to.equal(1);

  const received = await token.balanceOf(victim);
  return {
    victimTx,
    victimStatus: receipts[1].status,
    botAmount,
    received,
    loss: expected - received,
    lossPercent: Number(((expected - received) * 1000000n) / expected) / 10000,
    profit: (await ethers.provider.getBalance(bot)) - botBefore, // gas compris, hors approve
  };
}

describe("MiniDEX - attaques et cas limites", function () {
  // Même si un test échoue, le suivant repart avec l'automine actif
  afterEach(async function () {
    await m.restoreMining();
    expect(await network.provider.send("hardhat_getAutomine")).to.equal(true);
  });

  describe("Attaque sandwich", function () {
    it("est rentable sur MiniDEXVulnerable", async function () {
      const contracts = await loadFixture(deployVulnerable);
      const result = await sandwich(contracts, { slippage: null, adaptive: false });
      expect(result.victimStatus).to.equal(1);
      expect(result.loss).to.be.greaterThan(0);
      expect(result.profit).to.be.greaterThan(0);
    });

    it("annule le swap de la victime sur MiniDEXSecure si la limite est dépassée", async function () {
      const contracts = await loadFixture(deploySecure);
      const { dex, victim } = contracts;
      const victimBefore = await ethers.provider.getBalance(victim);
      const result = await sandwich(contracts, { slippage: 100n, adaptive: false });

      expect(result.victimStatus).to.equal(0);
      expect(await m.getRevertReason(dex, result.victimTx.hash)).to.equal("Slippage trop eleve");
      expect(result.received).to.equal(0);
      // La victime garde ses 10 ETH et ne paie que le gas ; le bot perd de l'argent
      const gas = await m.getGasCost(result.victimTx.hash);
      expect(await ethers.provider.getBalance(victim)).to.equal(victimBefore - gas);
      expect(result.profit).to.be.lessThan(0);
    });

    it("LIMITE : reste rentable sur MiniDEXSecure si le bot s'adapte à la tolérance", async function () {
      const contracts = await loadFixture(deploySecure);
      const result = await sandwich(contracts, { slippage: 100n, adaptive: true });
      expect(result.victimStatus).to.equal(1);
      expect(result.lossPercent).to.be.within(0, 1);
      expect(result.profit).to.be.greaterThan(0);
    });
  });

  describe("MiniDEXSecure - fonctionnement normal", function () {
    it("échange de l'ETH contre des jetons", async function () {
      const { token, dex, victim } = await loadFixture(deploySecure);
      const expected = await dex.getAmountOut(VICTIM_AMOUNT, ETH_RESERVE, TOKEN_RESERVE);
      const swap = dex
        .connect(victim)
        .swapEthForToken(withSlippage(expected, 100n), await inFiveMinutes(), {
          value: VICTIM_AMOUNT,
        });
      await expect(swap).to.changeTokenBalances(token, [dex, victim], [-expected, expected]);
      expect(await dex.reserveEth()).to.equal(ETH_RESERVE + VICTIM_AMOUNT);
      expect(await dex.reserveToken()).to.equal(TOKEN_RESERVE - expected);
    });

    it("échange des jetons contre de l'ETH, avec un minimum exactement atteint", async function () {
      const { dex, owner } = await loadFixture(deploySecure);
      const expected = await dex.getAmountOut(eth("1000"), TOKEN_RESERVE, ETH_RESERVE);
      const swap = dex
        .connect(owner)
        .swapTokenForEth(eth("1000"), expected, await inFiveMinutes());
      await expect(swap).to.changeEtherBalances([dex, owner], [-expected, expected]);
      expect(await dex.reserveEth()).to.equal(ETH_RESERVE - expected);
    });

    it("garde le même prix quand le propriétaire ajoute de la liquidité", async function () {
      const { dex } = await loadFixture(deploySecure);
      // Maximum de 5 000 jetons, mais 1 ETH en demande exactement 1 000
      await dex.addLiquidity(eth("5000"), eth("1000"), await inFiveMinutes(), {
        value: eth("1"),
      });
      expect(await dex.reserveEth()).to.equal(eth("101"));
      expect(await dex.reserveToken()).to.equal(eth("101000"));
    });
  });

  describe("MiniDEXSecure - cas limites", function () {
    it("refuse une deadline expirée, dans les deux sens", async function () {
      const { dex, owner } = await loadFixture(deploySecure);
      const expired = (await time.latest()) - 1;
      await expect(
        dex.connect(owner).swapEthForToken(1, expired, { value: eth("1") })
      ).to.be.revertedWith("Deadline depassee");
      await expect(
        dex.connect(owner).swapTokenForEth(eth("1000"), 1, expired)
      ).to.be.revertedWith("Deadline depassee");
    });

    it("annule une transaction restée trop longtemps dans le mempool", async function () {
      const { dex, victim } = await loadFixture(deploySecure);
      const deadline = await inFiveMinutes();
      await m.stopMining();
      const tx = await dex
        .connect(victim)
        .swapEthForToken(1, deadline, { ...VICTIM_FEES, value: eth("1") });
      await time.setNextBlockTimestamp(deadline + 1);
      await m.mineBlock();
      expect(await m.getRevertReason(dex, tx.hash)).to.equal("Deadline depassee");
    });

    it("accepte un swap exactement à la deadline", async function () {
      const { dex, victim } = await loadFixture(deploySecure);
      const deadline = await inFiveMinutes();
      await time.setNextBlockTimestamp(deadline);
      await expect(dex.connect(victim).swapEthForToken(1, deadline, { value: eth("1") })).to.emit(
        dex,
        "SwapEthForToken"
      );
    });

    it("refuse un swap sous le minimum, à 1 wei près, dans les deux sens", async function () {
      const { dex, owner } = await loadFixture(deploySecure);
      const deadline = await inFiveMinutes();
      const tokensOut = await dex.getAmountOut(eth("1"), ETH_RESERVE, TOKEN_RESERVE);
      const ethOut = await dex.getAmountOut(eth("1000"), TOKEN_RESERVE, ETH_RESERVE);
      await expect(
        dex.connect(owner).swapEthForToken(tokensOut + 1n, deadline, { value: eth("1") })
      ).to.be.revertedWith("Slippage trop eleve");
      await expect(
        dex.connect(owner).swapTokenForEth(eth("1000"), ethOut + 1n, deadline)
      ).to.be.revertedWith("Slippage trop eleve");
    });

    it("refuse un montant nul", async function () {
      const { dex } = await loadFixture(deploySecure);
      const deadline = await inFiveMinutes();
      await expect(dex.swapEthForToken(1, deadline)).to.be.revertedWith("Montant nul");
      await expect(dex.swapTokenForEth(0, 1, deadline)).to.be.revertedWith("Montant nul");
      await expect(dex.addLiquidity(eth("1000"), 1, deadline)).to.be.revertedWith("Montant nul");
      await expect(
        dex.addLiquidity(0, 1, deadline, { value: eth("1") })
      ).to.be.revertedWith("Montant nul");
    });

    it("refuse un minAmountOut nul", async function () {
      const { dex } = await loadFixture(deploySecure);
      const deadline = await inFiveMinutes();
      await expect(
        dex.swapEthForToken(0, deadline, { value: eth("1") })
      ).to.be.revertedWith("minAmountOut requis");
      await expect(dex.swapTokenForEth(eth("1"), 0, deadline)).to.be.revertedWith(
        "minAmountOut requis"
      );
    });
  });

  // Faille F-05 de l'audit manuel
  describe("Sandwich autour de addLiquidity", function () {
    // Le propriétaire dépose 50 ETH et pense donner 50 000 jetons.
    // Le bot achète avant lui pour changer la proportion, puis revend après.
    async function sandwichDeposit({ token, dex, owner, bot }, isSecure) {
      const deadline = await inFiveMinutes();
      const botArgs = isSecure ? [1, deadline] : [];
      const ownerLimits = isSecure ? [eth("49500"), deadline] : []; // tolérance de 1 %
      const ownerTokens = await token.balanceOf(owner);
      const botBefore = await ethers.provider.getBalance(bot);
      await m.stopMining();

      const ownerTx = await dex
        .connect(owner)
        .addLiquidity(eth("50000"), ...ownerLimits, { ...VICTIM_FEES, value: eth("50") });

      const { tx } = await m.findPendingCall(bot, dex, "addLiquidity");
      const fees = m.feesToOutbid(tx);
      const nonce = await ethers.provider.getTransactionCount(bot.address, "pending");
      const botTokens = await dex.getAmountOut(BOT_MAX_AMOUNT, ETH_RESERVE, TOKEN_RESERVE);
      const buyTx = await dex
        .connect(bot)
        .swapEthForToken(...botArgs, { ...fees, value: BOT_MAX_AMOUNT, nonce });
      const sellTx = await dex.connect(bot).swapTokenForEth(botTokens, ...botArgs, {
        ...fees,
        maxPriorityFeePerGas: m.getPriority(tx) / 2n,
        nonce: nonce + 1,
      });
      await m.mineBlock();

      const receipts = [];
      for (const { hash } of [buyTx, ownerTx, sellTx]) {
        receipts.push(await ethers.provider.getTransactionReceipt(hash));
      }
      expect(receipts.map((receipt) => receipt.index)).to.deep.equal([0, 1, 2]);
      expect(new Set(receipts.map((receipt) => receipt.blockNumber)).size).to.equal(1);
      return {
        ownerTx,
        ownerStatus: receipts[1].status,
        deposited: ownerTokens - (await token.balanceOf(owner)),
        profit: (await ethers.provider.getBalance(bot)) - botBefore,
      };
    }

    it("est rentable sur MiniDEXVulnerable", async function () {
      const result = await sandwichDeposit(await loadFixture(deployVulnerable), false);
      expect(result.ownerStatus).to.equal(1);
      expect(result.deposited).to.be.lessThan(eth("50000"));
      expect(result.profit).to.be.greaterThan(0);
    });

    it("échoue sur MiniDEXSecure : dépôt annulé et perte pour le bot", async function () {
      const contracts = await loadFixture(deploySecure);
      const result = await sandwichDeposit(contracts, true);
      expect(result.ownerStatus).to.equal(0);
      expect(await m.getRevertReason(contracts.dex, result.ownerTx.hash)).to.equal("Prix modifie");
      expect(result.deposited).to.equal(0);
      expect(result.profit).to.be.lessThan(0);
    });

    it("accepte le minimum exact et refuse 1 wei de plus", async function () {
      const { dex } = await loadFixture(deploySecure);
      const deadline = await inFiveMinutes();
      const value = eth("1"); // demande exactement 1 000 jetons
      await expect(
        dex.addLiquidity(eth("2000"), eth("1000") + 1n, deadline, { value })
      ).to.be.revertedWith("Prix modifie");
      await expect(dex.addLiquidity(eth("2000"), eth("1000"), deadline, { value }))
        .to.emit(dex, "LiquidityAdded")
        .withArgs(value, eth("1000"));
    });

    it("refuse un dépôt au-dessus du maximum", async function () {
      const { dex } = await loadFixture(deploySecure);
      await expect(
        dex.addLiquidity(eth("999"), 1, await inFiveMinutes(), { value: eth("1") })
      ).to.be.revertedWith("Pas assez de tokens");
    });

    it("refuse une deadline expirée et un minimum nul", async function () {
      const { dex } = await loadFixture(deploySecure);
      const value = eth("1");
      await expect(
        dex.addLiquidity(eth("1000"), 1, (await time.latest()) - 1, { value })
      ).to.be.revertedWith("Deadline depassee");
      await expect(
        dex.addLiquidity(eth("1000"), 0, await inFiveMinutes(), { value })
      ).to.be.revertedWith("minTokenAmount requis");
    });

    it("reste réservé au propriétaire", async function () {
      const { dex, bot } = await loadFixture(deploySecure);
      await expect(
        dex.connect(bot).addLiquidity(eth("1000"), 1, await inFiveMinutes(), { value: eth("1") })
      ).to.be.revertedWithCustomError(dex, "OwnableUnauthorizedAccount");
    });
  });

  describe("Tableau comparatif du slippage", function () {
    it("la perte de la victime et le profit du bot augmentent avec la tolérance", async function () {
      const cases = [
        { label: "0,1 %", slippage: 10n },
        { label: "0,5 %", slippage: 50n },
        { label: "1 %", slippage: 100n },
        { label: "5 %", slippage: 500n },
        { label: "sans protection", slippage: null },
      ];
      const rows = [];
      let previous = null;

      for (const { label, slippage } of cases) {
        // Chaque cas repart d'un DEX neuf, avec les mêmes réserves
        await m.restoreMining();
        const contracts = await loadFixture(slippage === null ? deployVulnerable : deploySecure);
        const result = await sandwich(contracts, { slippage, adaptive: slippage !== null });

        expect(result.victimStatus).to.equal(1);
        if (slippage !== null) {
          expect(result.lossPercent).to.be.at.most(Number(slippage) / 100);
        }
        if (previous) {
          expect(result.loss).to.be.greaterThan(previous.loss);
          expect(result.profit).to.be.greaterThan(previous.profit);
        }
        previous = result;

        const format = (value, digits) => Number(ethers.formatEther(value)).toFixed(digits);
        rows.push({
          "Tolérance": label,
          "Achat du bot (ETH)": format(result.botAmount, 4),
          "Perte victime (MTK)": format(result.loss, 2),
          "Perte victime (%)": result.lossPercent.toFixed(2),
          "Profit net bot (ETH)": format(result.profit, 5),
        });
      }
      console.log("\nVictime : 10 ETH. DEX : 100 ETH / 100 000 MTK. Bot : 20 ETH au maximum.");
      console.log("Profit net : gas de l'achat et de la revente compris, hors approve.");
      console.table(rows);
    });
  });
});
