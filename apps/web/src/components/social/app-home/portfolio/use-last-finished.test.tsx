import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useLastFinished } = await import("./use-last-finished.ts");

test("positions stand on the last finished read of the same wallet until the next one", async (t) => {
  let shown: readonly string[] | null = null;
  function Probe({ coins, wallet }: Readonly<{ coins: readonly string[] | null; wallet: string | undefined }>) {
    shown = useLastFinished(coins, wallet);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  t.after(() => act(async () => root.unmount()));
  const read = async (coins: readonly string[] | null, wallet = "a") => {
    await act(async () => root.render(<Probe coins={coins} wallet={wallet} />));
    return shown;
  };
  assert.equal(await read(null), null, "nothing is held before a first finished read");
  assert.deepEqual(await read(["MOON"]), ["MOON"]);
  assert.deepEqual(await read(null), ["MOON"], "a refresh takes nothing away");
  assert.equal(await read(null, "b"), null, "another wallet never inherits it");
  assert.deepEqual(await read([]), [], "a finished read with no coin does");
  assert.deepEqual(await read(null), []);
});
