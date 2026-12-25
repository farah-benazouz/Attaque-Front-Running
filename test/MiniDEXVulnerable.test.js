const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

// Fonctionnement normal du DEX, sans attaque
describe("MiniDEXVulnerable - fonctionnement normal", function () {
  const eth = ethers.parseEther; // le jeton a aussi 18 décimales
  const ETH_RESERVE = eth("10");
  const TOKEN_RESERVE = eth("10000");

  // DEX sans liquidité ; owner et alice ont des jetons et ont fait un approve
  async function deployEmptyFixture() {
    const [owner, alice] = await ethers.getSigners();
    const token = await ethers.deployContract("MockToken");
    const dex = await ethers.deployContract("MiniDEXVulnerable", [await token.getAddress()]);
    for (const user of [owner, alice]) {
      await token.mint(user.address, eth("100000"));
      await token.connect(user).approve(dex, ethers.MaxUint256);
    }
    return { token, dex, owner, alice };
  }

  // DEX avec 10 ETH et 10 000 jetons, soit 1 ETH = 1 000 jetons
  async function deployFixture() {
    const contracts = await deployEmptyFixture();
    await contracts.dex.addLiquidity(TOKEN_RESERVE, { value: ETH_RESERVE });
    return contracts;
  }

  async function getK(dex) {
    return (await dex.reserveEth()) * (await dex.reserveToken());
  }

  // Les réserves enregistrées doivent correspondre aux soldes réels
  async function expectReservesMatchBalances(dex, token) {
    expect(await dex.reserveEth()).to.equal(await ethers.provider.getBalance(dex));
    expect(await dex.reserveToken()).to.equal(await token.balanceOf(dex));
  }

  describe("addLiquidity", function () {
    it("enregistre le premier dépôt", async function () {
      const { dex, token } = await loadFixture(deployFixture);
      expect(await dex.reserveEth()).to.equal(ETH_RESERVE);
      expect(await dex.reserveToken()).to.equal(TOKEN_RESERVE);
      await expectReservesMatchBalances(dex, token);
    });

    it("garde le même prix au dépôt suivant", async function () {
      const { dex, token } = await loadFixture(deployFixture);
      // Maximum de 5 000 jetons, mais 1 ETH ne demande que 1 000 jetons
      await dex.addLiquidity(eth("5000"), { value: eth("1") });
      expect(await dex.reserveEth()).to.equal(eth("11"));
      expect(await dex.reserveToken()).to.equal(eth("11000"));
      await expectReservesMatchBalances(dex, token);
    });

    it("refuse un dépôt avec trop peu de jetons", async function () {
      const { dex } = await loadFixture(deployFixture);
      await expect(dex.addLiquidity(eth("999"), { value: eth("1") })).to.be.revertedWith(
        "Pas assez de tokens"
      );
    });

    it("refuse un montant nul", async function () {
      const { dex } = await loadFixture(deployFixture);
      await expect(dex.addLiquidity(eth("1000"))).to.be.revertedWith("Montant nul");
    });

    it("est réservé au propriétaire", async function () {
      const { dex, alice } = await loadFixture(deployFixture);
      await expect(
        dex.connect(alice).addLiquidity(eth("1000"), { value: eth("1") })
      ).to.be.revertedWithCustomError(dex, "OwnableUnauthorizedAccount");
    });
  });

  describe("getAmountOut", function () {
    it("applique x*y=k avec 0,3 % de frais", async function () {
      const { dex } = await loadFixture(deployFixture);
      // Calcul à la main : 10000 * 0,997 / (10 + 0,997)
      expect(await dex.getAmountOut(eth("1"), ETH_RESERVE, TOKEN_RESERVE)).to.equal(
        eth("906.610893880149131581")
      );
    });

    it("refuse un montant nul ou des réserves vides", async function () {
      const { dex } = await loadFixture(deployFixture);
      await expect(dex.getAmountOut(0, 1, 1)).to.be.revertedWith("Montant nul");
      await expect(dex.getAmountOut(1, 0, 1)).to.be.revertedWith("Pas de liquidite");
    });
  });

  describe("swapEthForToken", function () {
    it("échange 1 ETH contre des jetons", async function () {
      const { dex, token, alice } = await loadFixture(deployFixture);
      const expected = eth("906.610893880149131581");
      const kBefore = await getK(dex);

      const tx = await dex.connect(alice).swapEthForToken({ value: eth("1") });

      await expect(tx).to.changeEtherBalances([alice, dex], [-eth("1"), eth("1")]);
      await expect(tx).to.changeTokenBalances(token, [alice, dex], [expected, -expected]);
      await expect(tx).to.emit(dex, "SwapEthForToken").withArgs(alice.address, eth("1"), expected);
      // Les frais restent dans le DEX, donc k augmente
      expect(await getK(dex)).to.be.greaterThan(kBefore);
      await expectReservesMatchBalances(dex, token);
    });

    it("refuse un échange sans ETH", async function () {
      const { dex, alice } = await loadFixture(deployFixture);
      await expect(dex.connect(alice).swapEthForToken()).to.be.revertedWith("Montant nul");
    });

    it("refuse un échange sans liquidité", async function () {
      const { dex, alice } = await loadFixture(deployEmptyFixture);
      await expect(
        dex.connect(alice).swapEthForToken({ value: eth("1") })
      ).to.be.revertedWith("Pas de liquidite");
    });
  });

  describe("swapTokenForEth", function () {
    it("échange 1 000 jetons contre de l'ETH", async function () {
      const { dex, token, alice } = await loadFixture(deployFixture);
      const expected = eth("0.906610893880149131");
      const kBefore = await getK(dex);

      const tx = await dex.connect(alice).swapTokenForEth(eth("1000"));

      await expect(tx).to.changeEtherBalances([alice, dex], [expected, -expected]);
      await expect(tx).to.changeTokenBalances(token, [alice, dex], [-eth("1000"), eth("1000")]);
      await expect(tx)
        .to.emit(dex, "SwapTokenForEth")
        .withArgs(alice.address, eth("1000"), expected);
      expect(await getK(dex)).to.be.greaterThan(kBefore);
      await expectReservesMatchBalances(dex, token);
    });

    it("refuse un échange sans approve", async function () {
      const { dex, token, alice } = await loadFixture(deployFixture);
      await token.connect(alice).approve(dex, 0);
      await expect(
        dex.connect(alice).swapTokenForEth(eth("1000"))
      ).to.be.revertedWithCustomError(token, "ERC20InsufficientAllowance");
    });
  });

  it("un aller-retour sans autre échange coûte seulement les frais", async function () {
    const { dex, token, alice } = await loadFixture(deployFixture);
    const tokensBefore = await token.balanceOf(alice);
    await dex.connect(alice).swapEthForToken({ value: eth("1") });
    const received = (await token.balanceOf(alice)) - tokensBefore;

    const ethBack = await dex.connect(alice).swapTokenForEth.staticCall(received);
    expect(ethBack).to.be.lessThan(eth("1"));
    expect(ethBack).to.be.greaterThan(eth("0.99"));
  });
});
