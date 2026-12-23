import { afterEach, expect, test, vi } from "vite-plus/test";
import { constantText, dictionary, guestMedia } from "../testing/test-host";

afterEach(() => vi.restoreAllMocks());

test("a memory pool hands freed blocks out again until they are too old", async (t) => {
  const now = vi.spyOn(performance, "now").mockReturnValue(1000);
  const x = await guestMedia(t),
    age = await constantText(x, "kCMMemoryPoolOption_AgeOutPeriod");
  const pool = Number(
      await x.f("_CMMemoryPoolCreate", await dictionary(x, { [age]: await x.number(2) })),
    ),
    allocator = Number(await x.f("_CMMemoryPoolGetAllocator", pool));
  const allocate = (size: number) => x.f("_CFAllocatorAllocate", allocator, size, 0),
    free = (block: number) => x.f("_CFAllocatorDeallocate", allocator, block);
  const block = Number(await allocate(4096));
  expect(x.heap.live.get(block)).toBeGreaterThanOrEqual(4096);
  await free(block);
  expect(x.heap.live.get(block)).toBeTruthy();
  const other = Number(await allocate(64));
  expect(await allocate(4096)).toBe(block);
  await free(block);
  now.mockReturnValue(4000);
  await free(other);
  expect(x.heap.live.get(block)).toBe(undefined);
  await x.f("_CMMemoryPoolFlush", pool);
  expect(x.heap.live.get(other)).toBe(undefined);
  const last = Number(await allocate(32));
  await x.f("_CMMemoryPoolInvalidate", pool);
  expect(await allocate(32)).toBe(0);
  expect(x.heap.live.get(last)).toBeTruthy();
  await x.release(pool);
  await free(last);
  expect(x.heap.live.get(last)).toBe(undefined);
  expect(await x.f("_CMMemoryPoolGetAllocator", 0)).toBe(0);
});
