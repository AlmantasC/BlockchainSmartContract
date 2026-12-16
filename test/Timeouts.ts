import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();
const { loadFixture, time } = networkHelpers;

const State = { Created: 0n, Confirmed: 1n, Delivered: 2n, Completed: 3n, Refunded: 6n };
const PRICE = ethers.parseEther("0.1");
const DAY = 24n * 60n * 60n;

describe("Terminai", function () {
  async function placedFixture() {
    const [seller, buyer, courier, outsider] = await ethers.getSigners();
    const marketplace = await ethers.deployContract("Marketplace", [], seller);
    await marketplace.listProduct("Ausinės", PRICE);
    await marketplace.connect(buyer).placeOrder(0, { value: PRICE });
    return { marketplace, seller, buyer, courier, outsider };
  }

  async function confirmedFixture() {
    const f = await placedFixture();
    await f.marketplace.confirmOrder(0, f.courier.address);
    const deadline = await f.marketplace.deadlineOf(0);
    return { ...f, deadline };
  }

  async function deliveredFixture() {
    const f = await confirmedFixture();
    await f.marketplace.connect(f.courier).markDelivered(0);
    const deadline = await f.marketplace.deadlineOf(0);
    return { ...f, deadline };
  }

  it("terminai: pristatymui 7 d., gavimo patvirtinimui 3 d.", async function () {
    const { marketplace } = await loadFixture(placedFixture);
    expect(await marketplace.DELIVERY_PERIOD()).to.equal(7n * DAY);
    expect(await marketplace.RECEIPT_PERIOD()).to.equal(3n * DAY);
  });

  it("updatedAt atnaujinamas kiekvieno būsenos pokyčio metu, deadlineOf skaičiuojamas nuo jo", async function () {
    const { marketplace, buyer, courier } = await loadFixture(placedFixture);
    expect((await marketplace.getOrder(0)).updatedAt).to.equal(BigInt(await time.latest()));
    expect(await marketplace.deadlineOf(0)).to.equal(0n);

    await time.increase(1000);
    await marketplace.confirmOrder(0, courier.address);
    const confirmedAt = BigInt(await time.latest());
    expect((await marketplace.getOrder(0)).updatedAt).to.equal(confirmedAt);
    expect(await marketplace.deadlineOf(0)).to.equal(confirmedAt + 7n * DAY);

    await time.increase(1000);
    await marketplace.connect(courier).markDelivered(0);
    const deliveredAt = BigInt(await time.latest());
    expect(await marketplace.deadlineOf(0)).to.equal(deliveredAt + 3n * DAY);

    await marketplace.connect(buyer).confirmReceipt(0);
    expect(await marketplace.deadlineOf(0)).to.equal(0n);
  });

  describe("Pristatymo terminas – refundUndelivered", function () {
    it("likus 1 s iki termino grąžinti negalima", async function () {
      const { marketplace, buyer, deadline } = await loadFixture(confirmedFixture);
      await time.setNextBlockTimestamp(deadline - 1n);
      await expect(marketplace.connect(buyer).refundUndelivered(0))
        .to.be.revertedWithCustomError(marketplace, "DeadlineNotReached")
        .withArgs(deadline);
      expect((await marketplace.getOrder(0)).state).to.equal(State.Confirmed);
    });

    it("nuo termino momento pirkėjas atgauna pinigus", async function () {
      const { marketplace, buyer, deadline } = await loadFixture(confirmedFixture);
      await time.setNextBlockTimestamp(deadline);
      await expect(marketplace.connect(buyer).refundUndelivered(0))
        .to.emit(marketplace, "OrderRefunded")
        .withArgs(0n, buyer.address, PRICE);
      expect((await marketplace.getOrder(0)).state).to.equal(State.Refunded);
      expect(await marketplace.pendingWithdrawals(buyer.address)).to.equal(PRICE);

      await expect(marketplace.connect(buyer).withdraw()).to.changeEtherBalances(
        ethers,
        [buyer, marketplace],
        [PRICE, -PRICE],
      );
    });

    it("grąžinti gali tik to užsakymo pirkėjas", async function () {
      const { marketplace, seller, courier, outsider, deadline } = await loadFixture(confirmedFixture);
      await time.increaseTo(deadline);
      for (const who of [seller, courier, outsider]) {
        await expect(marketplace.connect(who).refundUndelivered(0)).to.be.revertedWithCustomError(
          marketplace,
          "NotBuyer",
        );
      }
    });

    it("grąžinti galima tik iš būsenos Confirmed", async function () {
      const { marketplace, buyer, courier } = await loadFixture(placedFixture);
      await expect(marketplace.connect(buyer).refundUndelivered(0))
        .to.be.revertedWithCustomError(marketplace, "InvalidState")
        .withArgs(State.Created, State.Confirmed);

      await marketplace.confirmOrder(0, courier.address);
      await marketplace.connect(courier).markDelivered(0);
      await time.increase(30n * DAY);
      await expect(marketplace.connect(buyer).refundUndelivered(0))
        .to.be.revertedWithCustomError(marketplace, "InvalidState")
        .withArgs(State.Delivered, State.Confirmed);
    });

    it("pavėlavęs kurjeris dar gali pristatyti, kol pirkėjas neatgavo pinigų", async function () {
      const { marketplace, buyer, courier, deadline } = await loadFixture(confirmedFixture);
      await time.increaseTo(deadline + DAY);
      await marketplace.connect(courier).markDelivered(0);
      await expect(marketplace.connect(buyer).refundUndelivered(0)).to.be.revertedWithCustomError(
        marketplace,
        "InvalidState",
      );
    });

    it("po grąžinimo nebegalima nei pristatyti, nei grąžinti antrą kartą", async function () {
      const { marketplace, buyer, courier, deadline } = await loadFixture(confirmedFixture);
      await time.increaseTo(deadline);
      await marketplace.connect(buyer).refundUndelivered(0);

      await expect(marketplace.connect(courier).markDelivered(0)).to.be.revertedWithCustomError(
        marketplace,
        "InvalidState",
      );
      await expect(marketplace.connect(buyer).refundUndelivered(0)).to.be.revertedWithCustomError(
        marketplace,
        "InvalidState",
      );
      expect(await marketplace.pendingWithdrawals(buyer.address)).to.equal(PRICE);
    });
  });

  describe("Gavimo patvirtinimo terminas – claimPayment", function () {
    it("likus 1 s iki termino pardavėjas atsiimti negali", async function () {
      const { marketplace, seller, deadline } = await loadFixture(deliveredFixture);
      await time.setNextBlockTimestamp(deadline - 1n);
      await expect(marketplace.claimPayment(0))
        .to.be.revertedWithCustomError(marketplace, "DeadlineNotReached")
        .withArgs(deadline);
      expect(await marketplace.pendingWithdrawals(seller.address)).to.equal(0n);
    });

    it("nuo termino momento mokėjimas priskiriamas pardavėjui", async function () {
      const { marketplace, seller, buyer, deadline } = await loadFixture(deliveredFixture);
      await time.setNextBlockTimestamp(deadline);
      await expect(marketplace.claimPayment(0))
        .to.emit(marketplace, "OrderCompleted")
        .withArgs(0n, buyer.address, PRICE);
      expect((await marketplace.getOrder(0)).state).to.equal(State.Completed);
      expect(await marketplace.pendingWithdrawals(seller.address)).to.equal(PRICE);
    });

    it("atsiimti be patvirtinimo gali tik pardavėjas", async function () {
      const { marketplace, buyer, courier, outsider, deadline } = await loadFixture(deliveredFixture);
      await time.increaseTo(deadline);
      for (const who of [buyer, courier, outsider]) {
        await expect(marketplace.connect(who).claimPayment(0)).to.be.revertedWithCustomError(
          marketplace,
          "NotSeller",
        );
      }
    });

    it("mokėjimas nepriskiriamas du kartus (claimPayment + confirmReceipt)", async function () {
      const { marketplace, seller, buyer, deadline } = await loadFixture(deliveredFixture);
      await time.increaseTo(deadline);
      await marketplace.claimPayment(0);

      await expect(marketplace.connect(buyer).confirmReceipt(0)).to.be.revertedWithCustomError(
        marketplace,
        "InvalidState",
      );
      await expect(marketplace.claimPayment(0)).to.be.revertedWithCustomError(marketplace, "InvalidState");
      expect(await marketplace.pendingWithdrawals(seller.address)).to.equal(PRICE);
    });

    it("pirkėjui patvirtinus gavimą, claimPayment nebegalimas", async function () {
      const { marketplace, seller, buyer, deadline } = await loadFixture(deliveredFixture);
      await marketplace.connect(buyer).confirmReceipt(0);
      await time.increaseTo(deadline);
      await expect(marketplace.claimPayment(0)).to.be.revertedWithCustomError(marketplace, "InvalidState");
      expect(await marketplace.pendingWithdrawals(seller.address)).to.equal(PRICE);
    });
  });
});
