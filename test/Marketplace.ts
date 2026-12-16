import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();
const { loadFixture } = networkHelpers;

// Užsakymo būsenos (turi sutapti su Marketplace.OrderState)
const State = { Created: 0n, Confirmed: 1n, Delivered: 2n, Completed: 3n, Cancelled: 4n, Rejected: 5n };

const PRICE = ethers.parseEther("0.1");

describe("Marketplace", function () {
  async function deployFixture() {
    const [seller, buyer, courier, outsider] = await ethers.getSigners();
    const marketplace = await ethers.deployContract("Marketplace", [], seller);
    await marketplace.listProduct("Belaidės ausinės", PRICE);
    return { marketplace, seller, buyer, courier, outsider };
  }

  /** Užsakymas sukurtas ir apmokėtas (būsena Created), orderId = 0. */
  async function placedOrderFixture() {
    const f = await deployFixture();
    await f.marketplace.connect(f.buyer).placeOrder(0, { value: PRICE });
    return f;
  }

  describe("Diegimas ir prekės", function () {
    it("pardavėjas yra sutartį įdiegusi paskyra", async function () {
      const { marketplace, seller } = await loadFixture(deployFixture);
      expect(await marketplace.seller()).to.equal(seller.address);
    });

    it("pardavėjas paskelbia prekę, išsaugomi duomenys ir įvykis", async function () {
      const { marketplace } = await loadFixture(deployFixture);
      const price = ethers.parseEther("0.25");
      await expect(marketplace.listProduct("Klaviatūra", price))
        .to.emit(marketplace, "ProductListed")
        .withArgs(1n, "Klaviatūra", price);

      expect(await marketplace.productCount()).to.equal(2n);
      const p = await marketplace.getProduct(1);
      expect(p.name).to.equal("Klaviatūra");
      expect(p.price).to.equal(price);
      expect(p.active).to.equal(true);
    });

    it("ne pardavėjas negali paskelbti prekės", async function () {
      const { marketplace, outsider } = await loadFixture(deployFixture);
      await expect(marketplace.connect(outsider).listProduct("X", 1n)).to.be.revertedWithCustomError(
        marketplace,
        "NotSeller",
      );
      expect(await marketplace.productCount()).to.equal(1n);
    });
  });

  describe("Sėkminga pagrindinė eiga", function () {
    it("užsakymas → patvirtinimas → pristatymas → gavimas → išmokėjimas", async function () {
      const { marketplace, seller, buyer, courier } = await loadFixture(deployFixture);
      const addr = await marketplace.getAddress();

      // 1. Pirkėjas užsako ir sumoka – pinigai pereina į sutartį
      await expect(marketplace.connect(buyer).placeOrder(0, { value: PRICE }))
        .to.emit(marketplace, "OrderPlaced")
        .withArgs(0n, 0n, buyer.address, PRICE);
      expect(await ethers.provider.getBalance(addr)).to.equal(PRICE);
      expect((await marketplace.getOrder(0)).state).to.equal(State.Created);

      // 2. Pardavėjas patvirtina ir paskiria kurjerį
      await expect(marketplace.connect(seller).confirmOrder(0, courier.address))
        .to.emit(marketplace, "OrderConfirmed")
        .withArgs(0n, courier.address);
      let order = await marketplace.getOrder(0);
      expect(order.state).to.equal(State.Confirmed);
      expect(order.courier).to.equal(courier.address);

      // 3. Kurjeris pažymi pristatymą
      await expect(marketplace.connect(courier).markDelivered(0))
        .to.emit(marketplace, "OrderDelivered")
        .withArgs(0n, courier.address);
      expect((await marketplace.getOrder(0)).state).to.equal(State.Delivered);

      // 4. Pirkėjas patvirtina gavimą – suma priskiriama pardavėjui
      await expect(marketplace.connect(buyer).confirmReceipt(0))
        .to.emit(marketplace, "OrderCompleted")
        .withArgs(0n, buyer.address, PRICE);
      order = await marketplace.getOrder(0);
      expect(order.state).to.equal(State.Completed);
      expect(await marketplace.pendingWithdrawals(seller.address)).to.equal(PRICE);

      // 5. Pardavėjas atsiima lėšas
      await expect(marketplace.connect(seller).withdraw()).to.changeEtherBalances(
        ethers,
        [seller, marketplace],
        [PRICE, -PRICE],
      );
      expect(await marketplace.pendingWithdrawals(seller.address)).to.equal(0n);
      expect(await ethers.provider.getBalance(addr)).to.equal(0n);
    });
  });

  describe("Neleistini veiksmai", function () {
    it("pašalinis negali patvirtinti užsakymo", async function () {
      const { marketplace, courier, outsider } = await loadFixture(placedOrderFixture);
      await expect(
        marketplace.connect(outsider).confirmOrder(0, courier.address),
      ).to.be.revertedWithCustomError(marketplace, "NotSeller");
      expect((await marketplace.getOrder(0)).state).to.equal(State.Created);
    });

    it("svetimas adresas negali pažymėti pristatymo", async function () {
      const { marketplace, seller, buyer, courier, outsider } = await loadFixture(placedOrderFixture);
      await marketplace.connect(seller).confirmOrder(0, courier.address);

      for (const who of [outsider, buyer, seller]) {
        await expect(marketplace.connect(who).markDelivered(0)).to.be.revertedWithCustomError(
          marketplace,
          "NotCourier",
        );
      }
      expect((await marketplace.getOrder(0)).state).to.equal(State.Confirmed);
    });

    it("tik pirkėjas gali patvirtinti gavimą", async function () {
      const { marketplace, seller, courier, outsider } = await loadFixture(placedOrderFixture);
      await marketplace.connect(seller).confirmOrder(0, courier.address);
      await marketplace.connect(courier).markDelivered(0);

      await expect(marketplace.connect(outsider).confirmReceipt(0)).to.be.revertedWithCustomError(
        marketplace,
        "NotBuyer",
      );
      await expect(marketplace.connect(courier).confirmReceipt(0)).to.be.revertedWithCustomError(
        marketplace,
        "NotBuyer",
      );
      expect(await marketplace.pendingWithdrawals(seller.address)).to.equal(0n);
    });

    it("negalima praleisti etapų (gavimas prieš pristatymą)", async function () {
      const { marketplace, buyer } = await loadFixture(placedOrderFixture);
      await expect(marketplace.connect(buyer).confirmReceipt(0))
        .to.be.revertedWithCustomError(marketplace, "InvalidState")
        .withArgs(State.Created, State.Delivered);
    });

    it("netinkama mokėjimo suma atmetama", async function () {
      const { marketplace, buyer } = await loadFixture(deployFixture);
      await expect(marketplace.connect(buyer).placeOrder(0, { value: PRICE - 1n }))
        .to.be.revertedWithCustomError(marketplace, "WrongPayment")
        .withArgs(PRICE - 1n, PRICE);
      await expect(marketplace.connect(buyer).placeOrder(0, { value: PRICE + 1n }))
        .to.be.revertedWithCustomError(marketplace, "WrongPayment")
        .withArgs(PRICE + 1n, PRICE);
      expect(await marketplace.orderCount()).to.equal(0n);
    });
  });

  describe("Atšaukimas ir grąžinimas", function () {
    it("pirkėjas atšaukia nepatvirtintą užsakymą ir atgauna pinigus", async function () {
      const { marketplace, buyer } = await loadFixture(placedOrderFixture);

      await expect(marketplace.connect(buyer).cancelOrder(0))
        .to.emit(marketplace, "OrderCancelled")
        .withArgs(0n, buyer.address, PRICE);
      expect((await marketplace.getOrder(0)).state).to.equal(State.Cancelled);

      await expect(marketplace.connect(buyer).withdraw()).to.changeEtherBalances(
        ethers,
        [buyer, marketplace],
        [PRICE, -PRICE],
      );
    });

    it("užsakymo negalima atšaukti po pardavėjo patvirtinimo", async function () {
      const { marketplace, seller, buyer, courier } = await loadFixture(placedOrderFixture);
      await marketplace.connect(seller).confirmOrder(0, courier.address);

      await expect(marketplace.connect(buyer).cancelOrder(0))
        .to.be.revertedWithCustomError(marketplace, "InvalidState")
        .withArgs(State.Confirmed, State.Created);
      expect(await marketplace.pendingWithdrawals(buyer.address)).to.equal(0n);
    });

    it("mokėjimas neišmokamas du kartus", async function () {
      const { marketplace, seller, buyer, courier } = await loadFixture(placedOrderFixture);
      await marketplace.connect(seller).confirmOrder(0, courier.address);
      await marketplace.connect(courier).markDelivered(0);
      await marketplace.connect(buyer).confirmReceipt(0);

      // antras gavimo patvirtinimas atmetamas – suma nepriskiriama antrą kartą
      await expect(marketplace.connect(buyer).confirmReceipt(0)).to.be.revertedWithCustomError(
        marketplace,
        "InvalidState",
      );
      await marketplace.connect(seller).withdraw();
      // antras atsiėmimas atmetamas
      await expect(marketplace.connect(seller).withdraw()).to.be.revertedWithCustomError(
        marketplace,
        "NothingToWithdraw",
      );
    });
  });
});
