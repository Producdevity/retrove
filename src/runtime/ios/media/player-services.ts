import type { ServiceHost } from "../services/host";
import { installMediaLibrary } from "./media-library";
import { installMediaQueries } from "./media-query";
import { installNowPlaying } from "./now-playing";
import { installRemoteCommands } from "./remote-commands";
import { installVolumeView } from "./volume-view";

/** MediaPlayer's library, queries, remote commands, Now Playing information and volume view. */
export function installMediaPlayerServices(host: ServiceHost): void {
  installMediaLibrary(host);
  installMediaQueries(host);
  installRemoteCommands(host);
  installNowPlaying(host);
  installVolumeView(host);
}
