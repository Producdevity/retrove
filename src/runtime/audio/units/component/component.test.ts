import { expect, test } from "vite-plus/test";
import { UnitFunctions } from "../../toolbox/names";
import { toolboxGuest } from "../../toolbox/testing/test-host";
import { tag } from "../../files/audio-file-format";
import { componentFunctions } from "./functions";

test("the names that load on demand are what the module has", () => {
  expect(Object.keys(componentFunctions(toolboxGuest().host)).sort()).toEqual(
    [...UnitFunctions].sort(),
  );
});

test("components have names, versions and functions that their instances can do", async () => {
  const x = toolboxGuest(),
    mixer = await x.unit("aumx", "mcmx"),
    output = await x.unit("auou", "rioc");
  expect(x.cf.value(await x.out("AudioComponentCopyName", tag("mcmx")))).toBe(
    "Apple: AUMultiChannelMixer",
  );
  expect(await x.out("AudioComponentGetVersion", tag("rioc"))).toBe(0x10000);
  expect(await x.call("AudioComponentGetVersion", 5, x.words(0))).toBe(-50);
  const can = (unit: number, selector: number) =>
    x.call("AudioComponentInstanceCanDo", unit, selector);
  expect([await can(mixer, 0xe), await can(mixer, 0x201), await can(output, 0x201)]).toEqual([
    1, 0, 1,
  ]);
  expect([await can(output, 0x14), await can(99, 1)]).toEqual([0, 0]);
});

test("what needs other apps or a processing unit reports that it is not there", async () => {
  const x = toolboxGuest(),
    output = await x.unit("auou", "rioc"),
    description = x.description("aurg", "game");
  expect(await x.call("AudioOutputUnitPublish", description, 1, 1, output)).toBe(-66748);
  expect(await x.call("AudioComponentRegister", description, 1, 1, 0x4000)).toBe(0);
  expect(x.warnings).toHaveLength(1);
  expect(await x.call("AudioOutputUnitGetHostIcon", output, 0)).toBe(0);
  expect(await x.raw("AudioComponentGetLastActiveTime", tag("rioc"))).toBe(0n);
  expect(await x.call("AudioUnitProcess", output, 0, 0, 64, 0)).toBe(-4);
  expect(await x.call("AudioUnitProcessMultiple", 99)).toBe(-50);
});
