import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();

const ACTIVE = new Set([0n, 1n, 2n]); // Created, Confirmed, Delivered – lėšos dar užrakintos
const STEPS = 250;

// Deterministinis generatorius (mulberry32): ta pati seka kiekvieną kartą
function rng(seed: number) {
  let a = seed >>> 0;
  return (n: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) % n);
  };
}

describe("Apskaitos invariantas (atsitiktinė veiksmų seka)", function () {
  it(`${STEPS} atsitiktinių veiksmų: balansas = užrakinta + priskirta, atmesti veiksmai nieko nekeičia`, async function () {
    this.timeout(300_000);
    const actors = (await ethers.getSigners()).slice(0, 6);
    const seller = actors[0];
    const m = await ethers.deployContract("Marketplace", [], seller);
    const addr = await m.getAddress();
    const prices = [ethers.parseEther("0.1"), ethers.parseEther("0.25")];
    for (const [i, p] of prices.entries()) await m.listProduct(`Prekė ${i}`, p);

    const rand = rng(20261216);
    const pick = <T>(xs: T[]) => xs[rand(xs.length)];

    async function snapshot() {
      const n = Number(await m.orderCount());
      const orders = await Promise.all([...Array(n).keys()].map((i) => m.getOrder(i)));
      const pending = await Promise.all(actors.map((a) => m.pendingWithdrawals(a.address)));
      const products = await Promise.all(prices.map((_, i) => m.getProduct(i)));
      return {
        orders: orders.map((o) => [o.buyer, o.state, o.updatedAt, o.courier, o.productId, o.amount].map(String)),
        pending: pending.map(String),
        products: products.map((p) => [p.price, p.active].map(String)),
        balance: String(await ethers.provider.getBalance(addr)),
        orders_: orders,
        pending_: pending,
      };
    }

    function checkInvariant(s: Awaited<ReturnType<typeof snapshot>>) {
      const locked = s.orders_.filter((o) => ACTIVE.has(o.state)).reduce((a, o) => a + o.amount, 0n);
      const assigned = s.pending_.reduce((a, x) => a + x, 0n);
      expect(BigInt(s.balance)).to.equal(locked + assigned);
    }

    const stats: Record<string, { ok: number; reverted: number }> = {};

    for (let step = 0; step < STEPS; step++) {
      const before = await snapshot();
      const count = before.orders_.length;
      const id = rand(count + 1); // kartais – neegzistuojantis užsakymas
      const order = before.orders_[id];
      // pusę kartų – teisingas dalyvis, kitaip – atsitiktinis
      const roleOr = (addr?: string) =>
        rand(2) === 0 && addr ? actors.find((a) => a.address === addr) ?? pick(actors) : pick(actors);

      const signerOf = (a: string) => actors.find((x) => x.address === a)!;
      const placeValid = (): [string, () => Promise<unknown>] => {
        const pid = rand(2);
        return ["placeOrder", () => m.connect(pick(actors.slice(1))).placeOrder(pid, { value: prices[pid] })];
      };

      // pusė žingsnių – vedami: būsenai tinkamas veiksmas, kad seka pasiektų visas būsenas
      function guided(): [string, () => Promise<unknown>] {
        const active = before.orders_.map((o, i) => [o, i] as const).filter(([o]) => ACTIVE.has(o.state));
        const withFunds = actors.filter((_, i) => before.pending_[i] > 0n);
        const r = rand(4);
        if (r === 0 || active.length === 0) return placeValid();
        if (r === 1 && withFunds.length) return ["withdraw", () => m.connect(pick(withFunds)).withdraw()];
        const [o, i] = pick(active);
        const buyer = signerOf(o.buyer);
        if (o.state === 0n) {
          const courier = pick(actors.filter((a) => a !== seller && a !== buyer));
          return pick<[string, () => Promise<unknown>]>([
            ["confirmOrder", () => m.connect(seller).confirmOrder(i, courier.address)],
            ["confirmOrder", () => m.connect(seller).confirmOrder(i, courier.address)],
            ["rejectOrder", () => m.connect(seller).rejectOrder(i)],
            ["cancelOrder", () => m.connect(buyer).cancelOrder(i)],
          ]);
        }
        if (o.state === 1n) {
          return pick<[string, () => Promise<unknown>]>([
            ["markDelivered", () => m.connect(signerOf(o.courier)).markDelivered(i)],
            ["refundUndelivered", () => m.connect(buyer).refundUndelivered(i)],
          ]);
        }
        return pick<[string, () => Promise<unknown>]>([
          ["confirmReceipt", () => m.connect(buyer).confirmReceipt(i)],
          ["claimPayment", () => m.connect(seller).claimPayment(i)],
        ]);
      }

      const actions: [string, () => Promise<unknown>][] = [
        ["placeOrder", () => {
          const pid = rand(3); // 2 – neegzistuojanti prekė
          const price = prices[pid] ?? 1n;
          const value = pick([price, price, price, price - 1n, price + 1n]);
          return m.connect(pick(actors)).placeOrder(pid, { value });
        }],
        ["confirmOrder", () => m.connect(roleOr(seller.address)).confirmOrder(id, pick(actors).address)],
        ["rejectOrder", () => m.connect(roleOr(seller.address)).rejectOrder(id)],
        ["cancelOrder", () => m.connect(roleOr(order?.buyer)).cancelOrder(id)],
        ["markDelivered", () => m.connect(roleOr(order?.courier)).markDelivered(id)],
        ["confirmReceipt", () => m.connect(roleOr(order?.buyer)).confirmReceipt(id)],
        ["refundUndelivered", () => m.connect(roleOr(order?.buyer)).refundUndelivered(id)],
        ["claimPayment", () => m.connect(roleOr(seller.address)).claimPayment(id)],
        ["withdraw", () => m.connect(pick(actors)).withdraw()],
        ["setProductActive", () => m.connect(roleOr(seller.address)).setProductActive(rand(3), rand(2) === 0)],
      ];

      if (rand(10) === 0) {
        await networkHelpers.time.increase((1 + rand(5)) * 24 * 60 * 60);
        continue;
      }

      const [name, send] = rand(2) === 0 ? guided() : actions[rand(actions.length)];
      stats[name] ??= { ok: 0, reverted: 0 };
      try {
        const tx = (await send()) as { wait: () => Promise<unknown> };
        await tx.wait();
        stats[name].ok++;
      } catch {
        stats[name].reverted++;
        const after = await snapshot();
        expect(after.orders, `${name} atmestas, bet užsakymai pakito`).to.deep.equal(before.orders);
        expect(after.pending, `${name} atmestas, bet priskirtos lėšos pakito`).to.deep.equal(before.pending);
        expect(after.products).to.deep.equal(before.products);
        expect(after.balance).to.equal(before.balance);
      }
      checkInvariant(await snapshot());
    }

    const final = await snapshot();
    const finalStates = new Set(final.orders_.map((o) => o.state));
    const total = Object.values(stats).reduce((a, s) => ({ ok: a.ok + s.ok, reverted: a.reverted + s.reverted }), {
      ok: 0,
      reverted: 0,
    });
    console.log(`      sėkmingų: ${total.ok}, atmestų: ${total.reverted}, užsakymų: ${final.orders_.length}`);
    console.log(`      galutinės būsenos: ${[...finalStates].sort().join(", ")}`);

    expect(total.ok).to.be.greaterThan(40);
    expect(total.reverted).to.be.greaterThan(40);
    for (const s of [3n, 4n, 5n, 6n]) expect(finalStates.has(s), `būsena ${s} nepasiekta`).to.equal(true);
  });
});
