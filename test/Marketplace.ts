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

  describe("Netinkami duomenys", function () {
    it("tuščias pavadinimas ir nulinė kaina atmetami", async function () {
      const { marketplace } = await loadFixture(deployFixture);
      await expect(marketplace.listProduct("", PRICE)).to.be.revertedWithCustomError(marketplace, "EmptyName");
      await expect(marketplace.listProduct("X", 0n)).to.be.revertedWithCustomError(marketplace, "ZeroPrice");
      expect(await marketplace.productCount()).to.equal(1n);
    });

    it("neegzistuojanti prekė ar užsakymas", async function () {
      const { marketplace, buyer } = await loadFixture(deployFixture);
      await expect(marketplace.connect(buyer).placeOrder(5, { value: PRICE }))
        .to.be.revertedWithCustomError(marketplace, "ProductNotFound")
        .withArgs(5n);
      await expect(marketplace.getOrder(0)).to.be.revertedWithCustomError(marketplace, "OrderNotFound");
      await expect(marketplace.connect(buyer).cancelOrder(0)).to.be.revertedWithCustomError(
        marketplace,
        "OrderNotFound",
      );
      await expect(marketplace.getProduct(9)).to.be.revertedWithCustomError(marketplace, "ProductNotFound");
    });

    it("išjungtos prekės užsakyti negalima, vėl įjungus – galima", async function () {
      const { marketplace, buyer } = await loadFixture(deployFixture);
      await expect(marketplace.setProductActive(0, false))
        .to.emit(marketplace, "ProductActiveChanged")
        .withArgs(0n, false);
      await expect(marketplace.connect(buyer).placeOrder(0, { value: PRICE })).to.be.revertedWithCustomError(
        marketplace,
        "ProductInactive",
      );
      await marketplace.setProductActive(0, true);
      await expect(marketplace.connect(buyer).placeOrder(0, { value: PRICE })).to.emit(marketplace, "OrderPlaced");
    });

    it("pardavėjas negali pirkti savo prekės", async function () {
      const { marketplace, seller } = await loadFixture(deployFixture);
      await expect(marketplace.connect(seller).placeOrder(0, { value: PRICE })).to.be.revertedWithCustomError(
        marketplace,
        "SellerCannotBuy",
      );
    });

    it("kurjeriu negali būti nulinis adresas, pardavėjas ar pirkėjas", async function () {
      const { marketplace, seller, buyer } = await loadFixture(placedOrderFixture);
      for (const c of [ethers.ZeroAddress, seller.address, buyer.address]) {
        await expect(marketplace.confirmOrder(0, c)).to.be.revertedWithCustomError(marketplace, "InvalidCourier");
      }
      const o = await marketplace.getOrder(0);
      expect(o.state).to.equal(State.Created);
      expect(o.courier).to.equal(ethers.ZeroAddress);
    });
  });

  describe("Teisės", function () {
    it("ne pardavėjas negali išjungti prekės ar atmesti užsakymo", async function () {
      const { marketplace, buyer, outsider } = await loadFixture(placedOrderFixture);
      await expect(marketplace.connect(outsider).setProductActive(0, false)).to.be.revertedWithCustomError(
        marketplace,
        "NotSeller",
      );
      await expect(marketplace.connect(buyer).rejectOrder(0)).to.be.revertedWithCustomError(marketplace, "NotSeller");
      expect((await marketplace.getProduct(0)).active).to.equal(true);
    });

    it("svetimas adresas negali atšaukti užsakymo", async function () {
      const { marketplace, seller, courier, outsider } = await loadFixture(placedOrderFixture);
      for (const who of [outsider, courier, seller]) {
        await expect(marketplace.connect(who).cancelOrder(0)).to.be.revertedWithCustomError(marketplace, "NotBuyer");
      }
      expect((await marketplace.getOrder(0)).state).to.equal(State.Created);
    });

    it("kurjeris gali pažymėti tik jam paskirtą užsakymą", async function () {
      const { marketplace, seller, buyer, courier, outsider } = await loadFixture(placedOrderFixture);
      await marketplace.connect(buyer).placeOrder(0, { value: PRICE });
      await marketplace.connect(seller).confirmOrder(0, courier.address);
      await marketplace.connect(seller).confirmOrder(1, outsider.address);

      await expect(marketplace.connect(courier).markDelivered(1)).to.be.revertedWithCustomError(
        marketplace,
        "NotCourier",
      );
      await marketplace.connect(outsider).markDelivered(1);
      expect((await marketplace.getOrder(0)).state).to.equal(State.Confirmed);
      expect((await marketplace.getOrder(1)).state).to.equal(State.Delivered);
    });

    it("pašalinis neturi ką atsiimti", async function () {
      const { marketplace, outsider } = await loadFixture(placedOrderFixture);
      await expect(marketplace.connect(outsider).withdraw()).to.be.revertedWithCustomError(
        marketplace,
        "NothingToWithdraw",
      );
    });
  });

  describe("Veiksmų tvarka ir pakartojimai", function () {
    it("pristatymo negalima pažymėti prieš patvirtinimą", async function () {
      const { marketplace, courier } = await loadFixture(placedOrderFixture);
      await expect(marketplace.connect(courier).markDelivered(0))
        .to.be.revertedWithCustomError(marketplace, "InvalidState")
        .withArgs(State.Created, State.Confirmed);
    });

    it("užsakymo negalima patvirtinti du kartus ar pakeisti kurjerio", async function () {
      const { marketplace, courier, outsider } = await loadFixture(placedOrderFixture);
      await marketplace.confirmOrder(0, courier.address);
      await expect(marketplace.confirmOrder(0, outsider.address)).to.be.revertedWithCustomError(
        marketplace,
        "InvalidState",
      );
      expect((await marketplace.getOrder(0)).courier).to.equal(courier.address);
    });

    it("pristatymo negalima pažymėti du kartus", async function () {
      const { marketplace, courier } = await loadFixture(placedOrderFixture);
      await marketplace.confirmOrder(0, courier.address);
      await marketplace.connect(courier).markDelivered(0);
      await expect(marketplace.connect(courier).markDelivered(0)).to.be.revertedWithCustomError(
        marketplace,
        "InvalidState",
      );
    });

    it("atšauktas užsakymas negrąžinamas antrą kartą ir nebetvirtinamas", async function () {
      const { marketplace, buyer, courier } = await loadFixture(placedOrderFixture);
      await marketplace.connect(buyer).cancelOrder(0);

      await expect(marketplace.connect(buyer).cancelOrder(0)).to.be.revertedWithCustomError(
        marketplace,
        "InvalidState",
      );
      await expect(marketplace.rejectOrder(0)).to.be.revertedWithCustomError(marketplace, "InvalidState");
      await expect(marketplace.confirmOrder(0, courier.address)).to.be.revertedWithCustomError(
        marketplace,
        "InvalidState",
      );
      expect(await marketplace.pendingWithdrawals(buyer.address)).to.equal(PRICE);
    });

    it("užbaigto užsakymo negalima atšaukti ar atmesti", async function () {
      const { marketplace, buyer, courier } = await loadFixture(placedOrderFixture);
      await marketplace.confirmOrder(0, courier.address);
      await marketplace.connect(courier).markDelivered(0);
      await marketplace.connect(buyer).confirmReceipt(0);

      await expect(marketplace.connect(buyer).cancelOrder(0)).to.be.revertedWithCustomError(
        marketplace,
        "InvalidState",
      );
      await expect(marketplace.rejectOrder(0)).to.be.revertedWithCustomError(marketplace, "InvalidState");
      expect(await marketplace.pendingWithdrawals(buyer.address)).to.equal(0n);
    });
  });

  describe("Pardavėjo atmetimas", function () {
    it("pardavėjas atmeta užsakymą, pirkėjas atgauna pinigus", async function () {
      const { marketplace, seller, buyer } = await loadFixture(placedOrderFixture);
      await expect(marketplace.connect(seller).rejectOrder(0))
        .to.emit(marketplace, "OrderRejected")
        .withArgs(0n, buyer.address, PRICE);
      expect((await marketplace.getOrder(0)).state).to.equal(State.Rejected);
      expect(await marketplace.pendingWithdrawals(seller.address)).to.equal(0n);

      await expect(marketplace.connect(buyer).withdraw())
        .to.emit(marketplace, "Withdrawal")
        .withArgs(buyer.address, PRICE);
    });
  });

  describe("Lėšų apskaita", function () {
    it("keli užsakymai: balansas = užrakintos sumos + neatsiimtos lėšos", async function () {
      const { marketplace, seller, buyer, courier, outsider } = await loadFixture(deployFixture);
      const price2 = ethers.parseEther("0.3");
      await marketplace.listProduct("Monitorius", price2);
      const addr = await marketplace.getAddress();

      await marketplace.connect(buyer).placeOrder(0, { value: PRICE }); // 0 – bus užbaigtas
      await marketplace.connect(outsider).placeOrder(1, { value: price2 }); // 1 – bus atšauktas
      await marketplace.connect(buyer).placeOrder(1, { value: price2 }); // 2 – liks Confirmed

      await marketplace.confirmOrder(0, courier.address);
      await marketplace.connect(courier).markDelivered(0);
      await marketplace.connect(buyer).confirmReceipt(0);
      await marketplace.connect(outsider).cancelOrder(1);
      await marketplace.confirmOrder(2, courier.address);

      const pendingSeller = await marketplace.pendingWithdrawals(seller.address);
      const pendingOutsider = await marketplace.pendingWithdrawals(outsider.address);
      expect(pendingSeller).to.equal(PRICE);
      expect(pendingOutsider).to.equal(price2);
      expect(await marketplace.pendingWithdrawals(buyer.address)).to.equal(0n);

      const escrow = price2; // užsakymas #2
      expect(await ethers.provider.getBalance(addr)).to.equal(escrow + pendingSeller + pendingOutsider);

      await marketplace.connect(outsider).withdraw();
      await marketplace.connect(seller).withdraw();
      expect(await ethers.provider.getBalance(addr)).to.equal(escrow);
    });

    it("prekės išjungimas nepaveikia jau sudaryto užsakymo", async function () {
      const { marketplace, buyer, courier } = await loadFixture(placedOrderFixture);
      await marketplace.setProductActive(0, false);
      await marketplace.confirmOrder(0, courier.address);
      await marketplace.connect(courier).markDelivered(0);
      await marketplace.connect(buyer).confirmReceipt(0);
      expect((await marketplace.getOrder(0)).amount).to.equal(PRICE);
    });

    it("pakartotinis įėjimas (reentrancy) į withdraw nepavyksta", async function () {
      const { marketplace } = await loadFixture(deployFixture);
      const attacker = await ethers.deployContract("ReentrantBuyer", [await marketplace.getAddress()]);
      await attacker.buy(0, { value: PRICE });
      await attacker.cancel(0);

      await expect(attacker.withdraw()).to.changeEtherBalances(ethers, [attacker, marketplace], [PRICE, -PRICE]);
      expect(await attacker.reentryAttempts()).to.equal(1n);
      expect(await attacker.reentrySucceeded()).to.equal(false);
      expect(await marketplace.pendingWithdrawals(await attacker.getAddress())).to.equal(0n);
    });

    it("jei gavėjas atmeta ETH, priskirtos lėšos neprarandamos", async function () {
      const { marketplace } = await loadFixture(deployFixture);
      const attacker = await ethers.deployContract("ReentrantBuyer", [await marketplace.getAddress()]);
      const attackerAddr = await attacker.getAddress();
      await attacker.buy(0, { value: PRICE });
      await attacker.cancel(0);
      await attacker.setAcceptEth(false);

      await expect(attacker.withdraw()).to.be.revertedWithCustomError(marketplace, "TransferFailed");
      expect(await marketplace.pendingWithdrawals(attackerAddr)).to.equal(PRICE);

      await attacker.setAcceptEth(true);
      await expect(attacker.withdraw()).to.changeEtherBalance(ethers, attacker, PRICE);
    });
  });
});
