const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

// Fonctionnement normal du puzzle, sans attaque
describe("PuzzleVulnerable - fonctionnement normal", function () {
  const SOLUTION = "blockchain";
  const REWARD = ethers.parseEther("5");

  async function deployFixture() {
    const [owner, alice, bob] = await ethers.getSigners();
    const puzzle = await ethers.deployContract("PuzzleVulnerable", [ethers.id(SOLUTION)], {
      value: REWARD,
    });
    return { puzzle, owner, alice, bob };
  }

  it("contient la récompense et le hash de la solution au départ", async function () {
    const { puzzle } = await loadFixture(deployFixture);
    expect(await ethers.provider.getBalance(puzzle)).to.equal(REWARD);
    expect(await puzzle.reward()).to.equal(REWARD);
    expect(await puzzle.solutionHash()).to.equal(ethers.id(SOLUTION));
    expect(await puzzle.solved()).to.equal(false);
  });

  it("refuse un déploiement sans récompense", async function () {
    const factory = await ethers.getContractFactory("PuzzleVulnerable");
    await expect(factory.deploy(ethers.id(SOLUTION))).to.be.revertedWith("Recompense requise");
  });

  it("paie la récompense à celui qui donne la bonne solution", async function () {
    const { puzzle, alice } = await loadFixture(deployFixture);
    await expect(puzzle.connect(alice).solve(SOLUTION)).to.changeEtherBalances(
      [puzzle, alice],
      [-REWARD, REWARD]
    );
    expect(await puzzle.winner()).to.equal(alice.address);
    expect(await puzzle.solved()).to.equal(true);
    expect(await puzzle.reward()).to.equal(0);
  });

  it("émet l'événement PuzzleSolved", async function () {
    const { puzzle, alice } = await loadFixture(deployFixture);
    await expect(puzzle.connect(alice).solve(SOLUTION))
      .to.emit(puzzle, "PuzzleSolved")
      .withArgs(alice.address, REWARD);
  });

  it("refuse une mauvaise solution", async function () {
    const { puzzle, alice } = await loadFixture(deployFixture);
    await expect(puzzle.connect(alice).solve("faux")).to.be.revertedWith("Mauvaise solution");
    expect(await puzzle.solved()).to.equal(false);
  });

  it("refuse une deuxième résolution", async function () {
    const { puzzle, alice, bob } = await loadFixture(deployFixture);
    await puzzle.connect(alice).solve(SOLUTION);
    await expect(puzzle.connect(bob).solve(SOLUTION)).to.be.revertedWith("Puzzle deja resolu");
  });
});
