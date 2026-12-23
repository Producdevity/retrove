import { blockServices } from "./block-services";
import { installExceptions } from "../foundation/exceptions";
import { installCookieStorage } from "../foundation/http-cookies";
import { installGLKit } from "../glkit/install";
import { installGameController } from "../gamecontroller/install";
import { installOfflineGameKit } from "../gamekit/offline";
import { installAudioSession } from "../media/audio-session";
import { ResumeRequests } from "../media/resume-requests";
import { installAvFoundationServices } from "./av-foundation";
import { installMediaPlayerServices } from "../media/player-services";
import { moviePlayers } from "../media/movie";
import { installMovieViewControllers } from "../media/movie-view-controller";
import { installAccounts } from "../services/accounts";
import { installAdBanners } from "../services/iad";
import { installCoreTelephony } from "../services/core-telephony";
import { installGeocoding } from "../services/geocoder";
import { installLocationRegions } from "../services/location-regions";
import { installActivity } from "../services/activity";
import { installActivityView } from "../services/activity-view";
import { installDocumentInteraction } from "../services/document-interaction";
import { installPrinting } from "../services/printing";
import { installReferenceLibrary } from "../services/reference-library";
import { installSocial } from "../services/social";
import { installSpriteKit } from "../spritekit/install";
import { installLocationManager } from "../services/core-location";
import { installMotionManager } from "../services/core-motion";
import { installCalendarEvents } from "../services/event-kit";
import type { ServiceHost } from "../services/host";
import { installLocationValues } from "../services/location-values";
import { installMessageComposers } from "../services/message-ui";
import { installTweetComposer } from "../services/twitter";
import { installStoreKit } from "../storekit/install";
import type { Diagnostic } from "../package/ipa";
import { installBackgroundTasks } from "../uikit/application/background-tasks";
import { installPasteboardImages } from "../uikit/pasteboard-images";
import { installPasteboardObjects } from "../uikit/pasteboard-objects";
import type { Application } from "./application";
import { installApplicationServices } from "./application";
import type { ObjcCore } from "./core";
import { standardHost } from "./core";
import { floatFromBits } from "../abi/scalars";
import { installLeaderboardRange } from "../gamekit/leaderboard-range";
import { installMediaGeometry } from "../media/media-geometry";
import { constantString } from "./exported-data";
import { structureSender } from "./structure-send";

const SIZE_WORDS = 2;
import type { FoundationFrameworks } from "./foundation-frameworks";
import type { HostResult } from "./host";
import type { MoviePlayers } from "./late-bindings";
import { callWithReceiver } from "./object-ownership";
import { pointerResult } from "./runtime-types";
import type { RunLoopServices } from "./run-loop-services";
import { installValueClasses } from "./value-classes";

const DIAGNOSTIC_LEVELS: readonly string[] = ["debug", "info", "warn", "error"];
function isDiagnosticLevel(level: string): level is DiagnosticLevel {
  return DIAGNOSTIC_LEVELS.includes(level);
}
const MOVIE_PLAYERS = "MPMoviePlayerController";
type DiagnosticLevel = Parameters<Diagnostic>[0];
export type Exceptions = ReturnType<typeof installExceptions>;
export interface AppServices {
  readonly exceptions: Exceptions;
  readonly movies: MoviePlayers;
  /** AVAudioSession's shared instance, created on first use. */
  readonly audioSession: () => number;
  /** What services installed later are built on. */
  readonly host: ServiceHost;
}
/** HTTP cookies, background tasks, Game Center and the StoreKit, MessageUI, location and iAd stubs. */
function installNetworkServices(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
  application: Application,
  service: ServiceHost,
): void {
  const { registry, ownership, strings, messenger, late } = core;
  const { input } = frameworks;
  installCookieStorage({
    ...standardHost(core),
    array: (values) => ownership.autorelease(input.array([...values])),
    items: input.items,
    urlHost: async (url) => {
      const value = url ? pointerResult(await messenger.send(url, "host")) : 0;
      return value ? strings.text(value).toLowerCase() : "";
    },
  });
  installBackgroundTasks({
    method: registry.method,
    state: () => application.lifecycle.state,
    copyBlock: (block) => late.dispatch().copy(block),
    releaseBlock: (block) => late.dispatch().release(block),
  });
  for (const install of [
    installOfflineGameKit,
    installMediaPlayerServices,
    installStoreKit,
    installMessageComposers,
    installTweetComposer,
    installAccounts,
    installCalendarEvents,
    installLocationManager,
    installAdBanners,
    installCoreTelephony,
    installGeocoding,
    installSocial,
    installPrinting,
    installDocumentInteraction,
    installReferenceLibrary,
    installActivity,
    installActivityView,
  ])
    install(service);
  installPasteboardImages({
    ...service,
    classNamed: (name) => registry.names.get(name) ?? 0,
    encode: (image, type) => late.input().images.encode(image, type),
    property: (value) => frameworks.foundation.property(value),
  });
  installPasteboardObjects({
    ...service,
    encode: (image, type) => late.input().images.encode(image, type),
    property: (value) => frameworks.foundation.property(value),
    items: input.items,
    channels: (color) => late.input().colors.rgba(color),
    color: (channels) => late.input().colors.create(channels),
  });
  const structures = { ...service, structure: registry.method };
  installLocationValues(structures);
  installLocationRegions({
    ...structures,
    data: (bytes) => frameworks.foundation.property(bytes),
  });
  installMotionManager(structures);
  installLeaderboardRange(structures);
  const sendStructure = structureSender(core);
  installMediaGeometry(structures, async (image) =>
    (await sendStructure(image, "size", [], SIZE_WORDS)).map(floatFromBits),
  );
}
/** NSException and NSNumberFormatter. */
function installFoundationServices(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
  throwException: (exception: number) => HostResult | Promise<HostResult>,
): Exceptions {
  const { memory, registry, ownership } = core;
  const { foundation: objects, input } = frameworks;
  const exceptions = installExceptions({
    ...standardHost(core),
    formatted: (format, argument) => objects.formatted(format, argument),
    throwException,
    emptyArray: () => ownership.autorelease(input.array([])),
    cString: memory.cString,
    read: memory.read,
    className: (pointer) =>
      (registry.classes.get(pointer) ?? registry.record(memory.read(pointer))).name,
  });
  return exceptions;
}
/** MPMoviePlayerController, its view controller and AVAudioSession. */
function installMovies(
  core: ObjcCore,
  service: ServiceHost,
  resume: ResumeRequests,
): AppServices["audioSession"] {
  const { registry, ownership, strings, messenger, late, ipa, options } = core;
  late.bindings.movies = moviePlayers({
    hostClass: registry.hostClass,
    method: registry.method,
    names: registry.names,
    alloc: ownership.alloc,
    destroy: ownership.destroy,
    retain: ownership.retain,
    release: ownership.releaseFromHost,
    string: strings.string,
    text: strings.text,
    send: messenger.send,
    write: core.memory.write,
    later: (task) => core.late.scheduler().later(task),
    ipa,
    mediaHost: options.mediaHost,
    needsMovieResume: (needed) => resume.set(MOVIE_PLAYERS, needed),
    diagnostic: (level, area, message, details) => {
      if (isDiagnosticLevel(level)) options.diagnostic(level, area, message, details);
    },
  });
  installMovieViewControllers({
    ...service,
    selector: registry.selector,
    classNamed: (name) => {
      const pointer = registry.names.get(name);
      if (!pointer) throw new Error(`Unknown class ${name}`);
      return pointer;
    },
    deallocController: (self) => service.deallocAs("UIViewController", self),
  });
  return installAudioSession(
    service,
    () => {
      if (!options.audio) throw new Error("Audio output is unavailable.");
      return options.audio.session;
    },
    (text) => constantString(core, text),
  );
}
function serviceHost(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
  application: Application,
  runLoop: RunLoopServices,
): ServiceHost {
  const { registry, ownership, strings, messenger } = core;
  return {
    ...standardHost(core),
    later: (task) => runLoop.scheduler.later(task),
    delay: (milliseconds, task) => runLoop.scheduler.delay(milliseconds, task),
    classNamed: (name) => registry.names.get(name) ?? 0,
    onBackground: (task) =>
      application.lifecycle.onBackground(async () => {
        // The undo groups of the last event end first, as they count as changes only then.
        await runLoop.mainQueue.drainOperations();
        await task();
      }),
    onForeground: (task) => application.lifecycle.onForeground(task),
    post: async (notification, object) => {
      const centers = registry.names.get("NSNotificationCenter") ?? 0,
        center = pointerResult(await messenger.send(centers, "defaultCenter"));
      await messenger.send(center, "postNotificationName:object:", [
        strings.string(notification),
        object,
      ]);
    },
    error: (code, domain) => frameworks.files.error(code, domain),
    array: (values) => ownership.autorelease(frameworks.input.array([...values])),
    ...blockServices(core),
    deallocAs: async (className, self) => {
      const dealloc = registry.lookup(registry.names.get(className) ?? 0, "dealloc");
      if (!dealloc || typeof dealloc === "number")
        throw new TypeError(`${className} dealloc is not a host method`);
      await callWithReceiver(dealloc, self);
    },
  };
}
/** The services apps reach through UIKit and Foundation, after the run loop exists. */
export function installAppServices(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
  application: Application,
  runLoop: RunLoopServices,
  throwException: (exception: number) => HostResult | Promise<HostResult>,
): AppServices {
  const service = serviceHost(core, frameworks, application, runLoop);
  installNetworkServices(core, frameworks, application, service);
  const exceptions = installFoundationServices(core, frameworks, throwException);
  installApplicationServices(core, application, {
    later: (task) => runLoop.scheduler.later(task),
    error: (code, domain) => frameworks.files.error(code, domain),
  });
  const resume = new ResumeRequests(core.options.needsMovieResume);
  const audioSession = installMovies(core, service, resume);
  installAvFoundationServices(core, service, resume);
  installGLKit(core, service);
  installSpriteKit(core, service);
  installGameController(core, service);
  frameworks.foundation.installConveniences();
  installValueClasses(core, frameworks, service);
  return { exceptions, movies: core.late.movies(), audioSession, host: service };
}
